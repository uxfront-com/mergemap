//! What the engine makes of the HTTP detector: its links, and what is left when it fails.

use std::{
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, Cursor, Write},
    sync::{Arc, Mutex},
};

use mergemap_engine::{Limits, Registry, RegistryError, serve};
use mergemap_language_core::{
    AdapterError, Descriptor, Extraction, Id, LanguageAnalyzer, ProjectIndex, Resolution,
    SourceFile,
};
use mergemap_language_python::Python;
use mergemap_language_typescript::TypeScript;
use serde_json::{Value, json};

const COMMIT: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

const WEB: &str = "import { url } from './url';
export const cancel = (id: string) => fetch(`/jobs/${id}/cancel`, { method: 'POST' });
";
const URL: &str = "export const url = '/jobs';\n";
const APP: &str = "from fastapi import FastAPI
import jobs

app = FastAPI()

@app.post('/jobs/{job_id}/cancel')
def cancel(job_id: str): ...
";
const SPECIFICATION: &str = "openapi: 3.1.0
paths:
  /jobs/{id}/cancel:
    post: {}
";

/// The Python adapter with another ID, or with calls that the detector can't take.
struct Changed {
    id: Option<&'static str>,
    breaks_calls: bool,
}

impl LanguageAnalyzer for Changed {
    fn descriptor(&self) -> Descriptor {
        let mut descriptor = Python::default().descriptor();
        if let Some(id) = self.id {
            descriptor.id = Id::try_from(id).unwrap();
        }
        descriptor
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        let mut extraction = Python::default().extract(file)?;
        if self.breaks_calls {
            for call in extraction.facts.calls.iter_mut().flatten() {
                call.reference = usize::MAX;
            }
        }
        Ok(extraction)
    }

    fn resolve(&self, project: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        Python::default().resolve(project)
    }
}

/// What the engine wrote.
#[derive(Clone, Default)]
struct Written(Arc<Mutex<Vec<u8>>>);

impl Write for Written {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn adapters() -> Vec<Box<dyn LanguageAnalyzer>> {
    vec![Box::new(Python::default()), Box::new(TypeScript::default())]
}

/// How many characters of a text one line has.
const PART: usize = 100_000;

/// A request with these files on both sides, where a file with no text is over the size limit.
fn request(files: &[(&str, Option<&str>)]) -> String {
    let mut lines = vec![
        json!({ "type": "analyze", "requestId": "r", "protocolVersion": 1, "base": COMMIT, "head": COMMIT }),
    ];
    for side in ["old", "new"] {
        for (path, text) in files {
            let mut hasher = DefaultHasher::new();
            text.hash(&mut hasher);
            let blob = format!("{:040x}", hasher.finish());
            let content = text.map_or("truncated", |_| "text");
            lines.push(json!({ "type": "file", "requestId": "r", "fileId": path, "side": side, "path": path, "blob": blob, "content": content }));
            if let Some(text) = text {
                // A line has a limit, so a long text takes several.
                let characters: Vec<char> = text.chars().collect();
                let parts: Vec<&[char]> = characters.chunks(PART).collect();
                let parts = if parts.is_empty() {
                    vec![&[][..]]
                } else {
                    parts
                };
                let last = parts.len() - 1;
                for (index, part) in parts.into_iter().enumerate() {
                    let data = String::from_iter(part);
                    lines.push(json!({ "type": "source", "requestId": "r", "fileId": path, "side": side, "index": index, "last": index == last, "data": data }));
                }
            }
        }
    }
    lines.push(json!({ "type": "end", "requestId": "r", "files": files.len() * 2 }));
    lines.iter().map(|line| format!("{line}\n")).collect()
}

fn output(adapters: Vec<Box<dyn LanguageAnalyzer>>, request: String) -> String {
    let written = Written::default();
    let registry = Registry::new(adapters).unwrap();
    serve(
        Cursor::new(request),
        written.clone(),
        registry,
        Limits::default(),
    )
    .unwrap();
    let bytes = written.0.lock().unwrap().clone();
    String::from_utf8(bytes).unwrap()
}

fn answer(adapters: Vec<Box<dyn LanguageAnalyzer>>, files: &[(&str, Option<&str>)]) -> Vec<Value> {
    let output = output(adapters, request(files));
    let messages = output.lines();
    messages
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

fn project(specification: Option<&str>) -> [(&str, Option<&str>); 5] {
    [
        ("web.ts", Some(WEB)),
        ("url.ts", Some(URL)),
        ("app.py", Some(APP)),
        ("jobs.py", Some("A = 1\n")),
        ("openapi.yaml", specification),
    ]
}

/// The facts of the detector, or of everything else.
fn facts(messages: &[Value], of_detector: bool) -> Vec<&Value> {
    let is_wanted =
        |it: &&Value| it["type"] == "facts" && (it["producer"]["id"] == "http") == of_detector;
    messages.iter().filter(is_wanted).collect()
}

fn framework<'m>(messages: &'m [Value], file: &str) -> &'m Value {
    let mut records = messages.iter().filter(|it| it["type"] == "coverage");
    let record = records.find(|it| it["coverage"]["scope"]["fileId"] == file);
    &record.unwrap()["coverage"]["capabilities"]["framework"]
}

fn producers(messages: &[Value]) -> Vec<&str> {
    let complete = messages.last().unwrap()["analyzers"].as_array().unwrap();
    let ids = complete.iter().map(|it| it["id"].as_str().unwrap());
    ids.collect()
}

/// Checks that only what the detector adds differs from the answer with a whole specification.
#[track_caller]
fn assert_rest_is_unchanged(messages: &[Value]) {
    let whole = answer(adapters(), &project(Some(SPECIFICATION)));
    let kept = facts(messages, false);
    assert_eq!(kept, facts(&whole, false));
    let count = |field: &str| -> usize {
        let of_each = kept.iter().map(|it| it[field].as_array().unwrap().len());
        of_each.sum()
    };
    // Each side has the two imports, and something is declared.
    assert_eq!(count("edges"), 4);
    assert!(count("declarations") > 0);
    for capability in ["syntax", "semantics", "repository"] {
        let of = |messages: &[Value]| -> Vec<Value> {
            let records = messages.iter().filter(|it| it["type"] == "coverage");
            records
                .filter(|it| it["coverage"]["scope"]["fileId"] != "openapi.yaml")
                .map(|it| it["coverage"]["capabilities"][capability].clone())
                .collect()
        };
        assert_eq!(of(messages), of(&whole), "{capability}");
    }
}

#[test]
fn links_a_call_to_its_route_through_the_operation() {
    let messages = answer(adapters(), &project(Some(SPECIFICATION)));
    let found = facts(&messages, true);
    assert_eq!(found.len(), 2);
    for (facts, side) in found.iter().zip(["old", "new"]) {
        assert_eq!(facts["side"], side);
        assert_eq!(facts["fileId"], "web.ts");
        assert_eq!(facts["linksComplete"], true);
        let edges = facts["edges"].as_array().unwrap();
        assert_eq!(edges.len(), 1);
        let edge = &edges[0]["edge"];
        assert_eq!(edge["kind"], "http");
        assert_eq!(edge["status"], "resolved");
        assert_eq!(
            edge["target"],
            json!({ "kind": "file", "fileId": "app.py" })
        );
        let at = |text: &str, word: &str| {
            let start = text.find(word).unwrap();
            json!({ "start": start, "end": start + word.len() })
        };
        assert_eq!(edges[0]["spans"], json!([at(WEB, "fetch")]));
        assert_eq!(
            edges[0]["via"],
            json!([
                { "fileId": "openapi.yaml", "span": at(SPECIFICATION, "post") },
                { "fileId": "app.py", "span": at(APP, "post") },
            ])
        );
    }
    for file in ["web.ts", "app.py", "openapi.yaml"] {
        assert_eq!(framework(&messages, file)["status"], "available", "{file}");
    }
    assert_eq!(
        producers(&messages),
        ["mergemap-engine", "python", "typescript", "http"]
    );
}

/// Together they're longer than the texts that wait to be read, so some are read before the last file is
/// there.
#[test]
fn reads_a_specification_among_more_text_than_waits_at_once() {
    let long = |name: &str| format!("# {name}\n{}", "# A comment.\n".repeat(400_000));
    let others = [long("a"), long("b"), long("c")];
    let [a, b, c] = others.each_ref().map(|it| Some(it.as_str()));
    for at in [0, 3] {
        let mut files = vec![("a.yaml", a), ("b.yaml", b), ("c.yaml", c)];
        files.insert(at, ("openapi.yaml", Some(SPECIFICATION)));
        files.extend([("web.ts", Some(WEB)), ("app.py", Some(APP))]);
        let messages = answer(adapters(), &files);
        let found = facts(&messages, true);
        let statuses = found
            .iter()
            .flat_map(|it| it["edges"].as_array().unwrap())
            .map(|it| it["edge"]["status"].as_str().unwrap());
        assert_eq!(statuses.collect::<Vec<_>>(), ["resolved"; 2], "{at}");
    }
}

#[test]
fn a_request_with_no_http_has_no_facts_of_the_detector() {
    let messages = answer(adapters(), &[("url.ts", Some(URL))]);
    assert_eq!(facts(&messages, true), Vec::<&Value>::new());
    assert_eq!(framework(&messages, "url.ts")["status"], "available");
    assert_eq!(
        producers(&messages),
        ["mergemap-engine", "python", "typescript"]
    );
}

#[test]
fn a_specification_that_is_not_valid_leaves_the_rest_unchanged() {
    let messages = answer(adapters(), &project(Some("openapi: 3.1.0\npaths: {\n")));
    assert_rest_is_unchanged(&messages);
    assert_eq!(
        framework(&messages, "openapi.yaml"),
        &json!({ "status": "unavailable", "reason": "It isn't a valid API specification." })
    );
    assert_eq!(
        framework(&messages, "web.ts"),
        &json!({ "status": "partial", "reason": "An API specification couldn't be read, so its links are unknown." })
    );
    assert_eq!(
        facts(&messages, true)[0]["edges"][0]["edge"]["status"],
        "candidate"
    );
}

#[test]
fn a_specification_over_the_size_limit_leaves_the_rest_unchanged() {
    let messages = answer(adapters(), &project(None));
    assert_rest_is_unchanged(&messages);
    assert_eq!(
        framework(&messages, "openapi.yaml"),
        &json!({ "status": "unavailable", "reason": "This file is too large to read." })
    );
    assert_eq!(
        framework(&messages, "web.ts")["reason"],
        "An API specification couldn't be read, so its links are unknown."
    );
}

#[test]
fn a_detector_that_fails_leaves_the_rest_unchanged() {
    let broken = Changed {
        id: None,
        breaks_calls: true,
    };
    let adapters: Vec<Box<dyn LanguageAnalyzer>> =
        vec![Box::new(broken), Box::new(TypeScript::default())];
    let messages = answer(adapters, &project(Some(SPECIFICATION)));
    assert_rest_is_unchanged(&messages);
    assert_eq!(facts(&messages, true), Vec::<&Value>::new());
    for file in ["web.ts", "app.py", "openapi.yaml"] {
        assert_eq!(
            framework(&messages, file),
            &json!({ "status": "unavailable", "reason": "The HTTP detector failed." }),
            "{file}"
        );
    }
    let found: Vec<_> = messages
        .iter()
        .filter(|it| it["type"] == "diagnostic")
        .collect();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["producer"]["id"], "http");
    assert_eq!(found[0]["severity"], "error");
    assert_eq!(
        found[0]["message"],
        "The HTTP detector failed. It stopped unexpectedly."
    );
    assert!(!producers(&messages).contains(&"http"));
}

#[test]
fn a_link_longer_than_a_line_is_left_out_and_said() {
    // Together the places of this many routes are more than a line holds.
    let mut app = "from fastapi import FastAPI\n\napp = FastAPI()\n".to_owned();
    let mut web = String::new();
    for at in 0..1500 {
        app += &format!("\n@app.get('/a{at}')\ndef a{at}(): ...\n");
        web += &format!("fetch('/a{at}');\n");
    }
    let path = format!("{}/app.py", "deep/".repeat(200));
    let messages = answer(adapters(), &[("web.ts", Some(&web)), (&path, Some(&app))]);
    let found = facts(&messages, true);
    assert_eq!(found.len(), 2);
    for facts in found {
        assert_eq!(facts["edges"], json!([]));
        assert_eq!(facts["linksComplete"], false);
    }
    assert_eq!(
        framework(&messages, "web.ts"),
        &json!({ "status": "partial", "reason": "A dependency of this file is too long to report." })
    );
}

#[test]
fn the_same_answer_every_time() {
    let same_answer = |files: &[(&str, Option<&str>)]| {
        let first = output(adapters(), request(files));
        assert!(first.contains("\"kind\":\"http\""));
        for _ in 0..5 {
            assert_eq!(first, output(adapters(), request(files)));
        }
    };
    same_answer(&project(Some(SPECIFICATION)));
    // Several guesses, and several routes in one file.
    let twice = format!("{APP}\n@app.post('/jobs/{{a}}/cancel')\ndef again(a: str): ...\n");
    same_answer(&[
        ("web.ts", Some(WEB)),
        ("a.py", Some(APP)),
        ("b.py", Some(&twice)),
        ("c.py", Some(APP)),
        ("openapi.yaml", Some(SPECIFICATION)),
    ]);
}

#[test]
fn no_adapter_can_have_the_detectors_id() {
    let named = Changed {
        id: Some("http"),
        breaks_calls: false,
    };
    let refused = Registry::new(vec![Box::new(named)]).err().unwrap();
    let id = Id::try_from("http").unwrap();
    assert_eq!(refused, RegistryError::DuplicateId(id));
}
