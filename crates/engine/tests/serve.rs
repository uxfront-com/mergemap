//! The engine over streams in memory, with adapters that misbehave on purpose.

use std::{
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, BufReader, Cursor, Read, Write},
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    thread,
    time::Duration,
};

use mergemap_engine::{Limits, Registry, RegistryError, serve};
use mergemap_language_core::{
    AdapterError, AnalyzerMessageSeverity, ByteSpan, Capability, CapabilityName, CapabilityReport,
    Declaration, DeclarationKind, DependencyEdgeKind, Descriptor, Diagnostic, Extraction,
    FileFacts, FileKind, Id, LanguageAnalyzer, Place, ProjectIndex, Reference, ReferenceKind,
    Resolution, ResolvedEdge, ResolvedTarget, Side, SourceFile, Text,
};
use serde_json::{Value, json};

type Extract = fn(&SourceFile<'_>) -> Result<Extraction, AdapterError>;
type Resolve = fn(&ProjectIndex<'_>) -> Result<Resolution, AdapterError>;

/// An adapter for `.x` files that does what a test tells it to.
struct Fake {
    id: &'static str,
    kinds: Vec<FileKind>,
    extract: Extract,
    resolve: Resolve,
}

impl LanguageAnalyzer for Fake {
    fn descriptor(&self) -> Descriptor {
        Descriptor {
            id: id(self.id),
            version: text("1"),
            kinds: self.kinds.clone(),
            capabilities: vec![CapabilityName::Syntax, CapabilityName::Semantics],
        }
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        (self.extract)(file)
    }

    fn resolve(&self, project: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        (self.resolve)(project)
    }
}

fn id(value: &str) -> Id {
    Id::try_from(value).unwrap()
}

fn text(value: &str) -> Text {
    Text::try_from(value).unwrap()
}

fn kind(id: &str, extensions: &[&str], filenames: &[&str]) -> FileKind {
    let owned = |names: &[&str]| names.iter().map(ToString::to_string).collect();
    FileKind {
        id: id.to_owned(),
        extensions: owned(extensions),
        filenames: owned(filenames),
    }
}

fn fake(id: &'static str, extract: Extract, resolve: Resolve) -> Box<dyn LanguageAnalyzer> {
    let kinds = vec![kind("x", &["x"], &[])];
    Box::new(Fake {
        id,
        kinds,
        extract,
        resolve,
    })
}

fn available(capability: CapabilityName) -> CapabilityReport {
    CapabilityReport {
        capability,
        status: Capability::Available,
    }
}

/// One declaration and one reference over the whole file, and everything available.
#[expect(
    clippy::unnecessary_wraps,
    reason = "it stands in for an adapter's function"
)]
fn extracts(file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
    let span = ByteSpan {
        start: 0,
        end: u32::try_from(file.text.len()).unwrap(),
    };
    Ok(Extraction {
        facts: FileFacts {
            declarations: vec![Declaration {
                name: text("it"),
                kind: DeclarationKind::Value,
                span,
            }],
            references: vec![Reference {
                name: text("other"),
                kind: ReferenceKind::Import,
                span,
            }],
            private: String::new(),
            calls: None,
            mentions: None,
        },
        diagnostics: vec![],
        coverage: vec![
            available(CapabilityName::Syntax),
            available(CapabilityName::Semantics),
        ],
    })
}

#[expect(
    clippy::unnecessary_wraps,
    reason = "it stands in for an adapter's function"
)]
fn resolves(_: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
    Ok(Resolution::default())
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

/// Serves one input, and gives the messages it wrote with why it failed, if it did.
fn answer(
    adapters: Vec<Box<dyn LanguageAnalyzer>>,
    limits: Limits,
    input: String,
) -> (Vec<Value>, Option<String>) {
    let written = Written::default();
    let registry = Registry::new(adapters).unwrap();
    let result = serve(Cursor::new(input), written.clone(), registry, limits);
    let bytes = written.0.lock().unwrap().clone();
    let messages = String::from_utf8(bytes)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    (messages, result.err().map(|failure| failure.to_string()))
}

const COMMIT: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

fn analyze() -> Value {
    json!({ "type": "analyze", "requestId": "r", "protocolVersion": 1, "base": COMMIT, "head": COMMIT })
}

fn file(id: &str, side: &str, path: &str) -> Value {
    json!({ "type": "file", "requestId": "r", "fileId": id, "side": side, "path": path, "blob": COMMIT, "content": "text" })
}

/// A blob for a text. Two texts never share one, since the engine reads each blob once.
fn blob_of(text: &str) -> String {
    let mut hasher = DefaultHasher::new();
    text.hash(&mut hasher);
    format!("{:040x}", hasher.finish())
}

/// The messages of one whole text file.
fn text_file(id: &str, side: &str, path: &str, text: &str) -> [Value; 2] {
    let mut announced = file(id, side, path);
    announced["blob"] = json!(blob_of(text));
    [announced, chunk(id, side, 0, true, text)]
}

fn chunk(id: &str, side: &str, index: usize, last: bool, data: &str) -> Value {
    json!({ "type": "source", "requestId": "r", "fileId": id, "side": side, "index": index, "last": last, "data": data })
}

fn end(files: usize) -> Value {
    json!({ "type": "end", "requestId": "r", "files": files })
}

fn lines(messages: &[Value]) -> String {
    messages
        .iter()
        .map(|message| format!("{message}\n"))
        .collect()
}

/// A request of text files on the new side, each `(id and path, text)`.
fn request(files: &[(&str, &str)]) -> String {
    let mut messages = vec![analyze()];
    for (path, text) in files {
        messages.extend(text_file(path, "new", path, text));
    }
    messages.push(end(files.len()));
    lines(&messages)
}

/// The messages of one type about one file.
fn about<'m>(messages: &'m [Value], kind: &str, file: &str) -> Vec<&'m Value> {
    let is_about = |message: &&Value| {
        message["type"] == kind
            && [
                &message["fileId"],
                &message["file"]["fileId"],
                &message["coverage"]["scope"]["fileId"],
            ]
            .contains(&&json!(file))
    };
    messages.iter().filter(is_about).collect()
}

fn capability<'m>(messages: &'m [Value], file: &str, name: &str) -> &'m Value {
    &about(messages, "coverage", file)[0]["coverage"]["capabilities"][name]
}

/// Answers with these adapters, and expects an answer.
fn answered(adapters: Vec<Box<dyn LanguageAnalyzer>>, input: String) -> Vec<Value> {
    let (messages, failure) = answer(adapters, Limits::default(), input);
    assert_eq!(failure, None);
    assert_eq!(messages.last().unwrap()["type"], "complete");
    messages
}

#[test]
fn keeps_the_rest_when_an_adapter_fails() {
    let breaks: [(&str, Extract); 2] = [
        ("an error", |file| match file.text {
            "bad" => Err(AdapterError {
                message: "It can't be parsed.".to_owned(),
            }),
            _ => extracts(file),
        }),
        ("a panic", |file| match file.text {
            "bad" => panic!("quoting {}", file.text),
            _ => extracts(file),
        }),
    ];
    let files = [("a.x", "bad"), ("b.x", "good")];
    for (case, extract) in breaks {
        let adapters = vec![
            fake("breaks", extract, resolves),
            fake("works", extracts, resolves),
        ];
        let messages = answered(adapters, request(&files));
        let diagnostics = about(&messages, "diagnostic", "a.x");
        assert_eq!(diagnostics.len(), 1, "{case}");
        assert_eq!(diagnostics[0]["producer"]["id"], "breaks");
        let message = diagnostics[0]["message"].as_str().unwrap();
        assert!(!message.contains("quoting"), "{message}");
        assert_eq!(message.contains("can't be parsed"), case == "an error");
        assert_eq!(about(&messages, "facts", "a.x").len(), 1, "{case}");
        assert_eq!(about(&messages, "facts", "b.x").len(), 2, "{case}");
        assert_eq!(capability(&messages, "a.x", "syntax")["status"], "partial");
        assert_eq!(
            capability(&messages, "a.x", "semantics")["status"],
            "partial"
        );
        assert_eq!(
            capability(&messages, "b.x", "syntax")["status"],
            "available"
        );

        let alone = answered(vec![fake("breaks", extract, resolves)], request(&files));
        assert_eq!(capability(&alone, "a.x", "syntax")["status"], "unavailable");
        assert_eq!(capability(&alone, "b.x", "syntax")["status"], "available");
    }

    let breaks: [(&str, Resolve); 2] = [
        ("an error", |_| {
            Err(AdapterError {
                message: "No root.".to_owned(),
            })
        }),
        ("a panic", |_| panic!("quoting")),
    ];
    for (case, resolve) in breaks {
        let adapters = vec![
            fake("breaks", extracts, resolve),
            fake("works", extracts, links),
        ];
        let messages = answered(adapters, request(&files));
        let mut diagnostics = messages.iter().filter(|it| it["type"] == "diagnostic");
        let diagnostic = diagnostics.next().unwrap();
        assert!(diagnostics.next().is_none(), "one diagnostic for {case}");
        assert_eq!(diagnostic["producer"]["id"], "breaks");
        assert!(diagnostic.get("file").is_none());
        for file in ["a.x", "b.x"] {
            let facts = about(&messages, "facts", file);
            assert_eq!(facts.len(), 2, "the facts from `extract` stay");
            assert_eq!(facts[0]["edges"], json!([]));
            assert_eq!(facts[1]["edges"].as_array().unwrap().len(), 1);
            assert_eq!(capability(&messages, file, "syntax")["status"], "available");
            assert_eq!(
                capability(&messages, file, "semantics")["status"],
                "partial"
            );
        }
        let alone = answered(vec![fake("breaks", extracts, resolve)], request(&files));
        assert_eq!(
            capability(&alone, "a.x", "semantics")["status"],
            "unavailable"
        );
    }
}

/// A link from each file's one reference to the side's first file.
#[expect(
    clippy::unnecessary_wraps,
    reason = "it stands in for an adapter's function"
)]
fn links(project: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
    let linked = project.files.iter().filter(|file| file.facts.is_some());
    Ok(Resolution {
        edges: linked
            .map(|file| {
                link(
                    file.id.clone(),
                    0,
                    ResolvedTarget::File(project.files[0].id.clone()),
                )
            })
            .collect(),
        ..Resolution::default()
    })
}

fn link(source: Id, reference: usize, target: ResolvedTarget) -> ResolvedEdge {
    ResolvedEdge {
        source,
        reference,
        kind: DependencyEdgeKind::Imports,
        target,
    }
}

/// An extraction with one diagnostic over the span the file's own text gives, as `start end`
/// after its last `|`.
#[expect(
    clippy::unnecessary_wraps,
    reason = "it stands in for an adapter's function"
)]
fn extracts_span(file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
    let (_, span) = file.text.rsplit_once('|').unwrap();
    let (start, end) = span.split_once(' ').unwrap();
    let span = ByteSpan {
        start: start.parse().unwrap(),
        end: end.parse().unwrap(),
    };
    Ok(Extraction {
        diagnostics: vec![diagnostic(Some(span))],
        coverage: vec![available(CapabilityName::Syntax)],
        ..Extraction::default()
    })
}

fn diagnostic(span: Option<ByteSpan>) -> Diagnostic {
    Diagnostic {
        severity: AnalyzerMessageSeverity::Warning,
        message: text("Look here."),
        span,
    }
}

#[test]
fn refuses_spans() {
    // `é` is bytes 0 and 1, and the line end is bytes 2 and 3.
    for (span, is_part) in [
        ("0 2", true),
        ("2 4", true),
        ("4 4", true),
        ("0 9000", false),
        ("9000 9000", false),
        ("4 2", false),
        ("1 2", false),
        ("0 1", false),
    ] {
        let input = request(&[("a.x", &format!("é\r\n|{span}")), ("b.x", "|0 0")]);
        let messages = answered(vec![fake("spans", extracts_span, resolves)], input);
        let found = about(&messages, "diagnostic", "a.x")[0];
        let status = &capability(&messages, "a.x", "syntax")["status"];
        assert_eq!(
            capability(&messages, "b.x", "syntax")["status"],
            "available"
        );
        if is_part {
            let (start, end) = span.split_once(' ').unwrap();
            let expected = json!({ "start": start.parse::<u32>().unwrap(), "end": end.parse::<u32>().unwrap() });
            assert_eq!(found["span"], expected);
            assert_eq!(status, "available", "{span}");
        } else {
            assert_eq!(found["severity"], "error", "{span}");
            assert_eq!(status, "unavailable", "{span}");
            assert!(about(&messages, "facts", "a.x").is_empty());
        }
    }

    // A span of a declaration and of a reference is held to the same rule.
    let breaks: [Extract; 2] = [
        |file| {
            let mut extraction = extracts(file)?;
            extraction.facts.declarations[0].span.end = 99;
            Ok(extraction)
        },
        |file| {
            let mut extraction = extracts(file)?;
            extraction.facts.references[0].span.end = 99;
            Ok(extraction)
        },
    ];
    for extract in breaks {
        let messages = answered(
            vec![fake("spans", extract, resolves)],
            request(&[("a.x", "é")]),
        );
        assert!(about(&messages, "facts", "a.x").is_empty());
        assert_eq!(
            capability(&messages, "a.x", "syntax")["status"],
            "unavailable"
        );
    }
}

#[test]
fn refuses_a_resolution_that_names_what_does_not_exist() {
    let breaks: [(&str, Resolve); 8] = [
        ("a source file", |_| {
            edges(vec![link(id("gone"), 0, ResolvedTarget::Unresolved)])
        }),
        ("a target file", |_| {
            edges(vec![link(id("a.x"), 0, ResolvedTarget::File(id("gone")))])
        }),
        ("a candidate file", |_| {
            edges(vec![link(
                id("a.x"),
                0,
                ResolvedTarget::Candidate(id("gone")),
            )])
        }),
        ("a reference", |_| {
            edges(vec![link(id("a.x"), 1, ResolvedTarget::Unresolved)])
        }),
        ("a diagnostic's file", |_| {
            Ok(Resolution {
                diagnostics: vec![(Place::File(id("gone")), diagnostic(None))],
                ..Resolution::default()
            })
        }),
        ("a diagnostic's span", |_| {
            let span = ByteSpan { start: 0, end: 1 };
            Ok(Resolution {
                diagnostics: vec![(Place::File(id("a.x")), diagnostic(Some(span)))],
                ..Resolution::default()
            })
        }),
        ("a report's file", |_| {
            Ok(Resolution {
                coverage: vec![(
                    Place::File(id("gone")),
                    available(CapabilityName::Semantics),
                )],
                ..Resolution::default()
            })
        }),
        ("a capability", |_| {
            Ok(Resolution {
                coverage: vec![(
                    Place::Root(String::new()),
                    available(CapabilityName::Framework),
                )],
                ..Resolution::default()
            })
        }),
    ];
    for (case, resolve) in breaks {
        let messages = answered(
            vec![fake("a", extracts, resolve)],
            request(&[("a.x", "text")]),
        );
        let semantics = capability(&messages, "a.x", "semantics");
        assert_eq!(semantics["status"], "unavailable", "{case}");
        let errors = messages.iter().filter(|it| it["severity"] == "error");
        assert_eq!(errors.count(), 1, "{case}");
        assert_eq!(about(&messages, "facts", "a.x")[0]["edges"], json!([]));
    }
}

#[expect(
    clippy::unnecessary_wraps,
    reason = "it stands in for an adapter's result"
)]
fn edges(edges: Vec<ResolvedEdge>) -> Result<Resolution, AdapterError> {
    Ok(Resolution {
        edges,
        ..Resolution::default()
    })
}

#[test]
fn passes_on_what_a_resolution_says_of_files_and_roots() {
    let resolve: Resolve = |project| {
        let place = |at: usize| Place::File(project.files[at].id.clone());
        let root = |path: &str| Place::Root(path.to_owned());
        let partial = |reason| CapabilityReport {
            capability: CapabilityName::Semantics,
            status: Capability::Partial(text(reason)),
        };
        let span = project.files[0].facts.map(|facts| facts.references[0].span);
        Ok(Resolution {
            edges: vec![],
            diagnostics: vec![
                (place(0), diagnostic(span)),
                (place(1), diagnostic(None)),
                (root("web"), diagnostic(None)),
            ],
            coverage: vec![
                (place(0), partial("One alias is missing.")),
                // The adapter has no facts for this one, so the report is left out.
                (place(1), available(CapabilityName::Semantics)),
                (root("web"), available(CapabilityName::Semantics)),
                (root("api"), partial("No config.")),
            ],
        })
    };
    let input = request(&[("a.x", "text"), ("b.txt", "text")]);
    let messages = answered(vec![fake("a", extracts, resolve)], input);
    assert_eq!(
        capability(&messages, "a.x", "semantics"),
        &json!({ "status": "partial", "reason": "One alias is missing." })
    );
    assert_eq!(
        about(&messages, "diagnostic", "a.x")[0]["span"],
        json!({ "start": 0, "end": 4 })
    );
    assert_eq!(about(&messages, "diagnostic", "b.txt").len(), 1);
    assert_eq!(
        capability(&messages, "b.txt", "semantics"),
        &json!({ "status": "unavailable", "reason": "No adapter reads this file." })
    );
    // After the files come the roots by path, then what is about no file.
    let after: Vec<&Value> = messages.iter().rev().take(4).rev().collect();
    assert_eq!(
        after[0]["coverage"]["scope"],
        json!({ "kind": "root", "path": "api" })
    );
    assert_eq!(
        after[1]["coverage"]["scope"],
        json!({ "kind": "root", "path": "web" })
    );
    let capabilities = &after[1]["coverage"]["capabilities"];
    assert_eq!(capabilities["repository"]["status"], "available");
    assert_eq!(capabilities["semantics"]["status"], "available");
    assert_eq!(capabilities["syntax"]["status"], "unavailable");
    assert_eq!(after[1]["side"], "new");
    assert_eq!(after[2]["type"], "diagnostic");
    assert!(after[2].get("file").is_none());
}

#[test]
fn a_failed_side_still_covers_its_roots() {
    let covers: Resolve = |project| {
        let covered =
            |path: &str, capability| (Place::Root(path.to_owned()), available(capability));
        Ok(Resolution {
            coverage: vec![
                covered("web", CapabilityName::Syntax),
                covered("web", CapabilityName::Semantics),
                covered("api", CapabilityName::Semantics),
            ],
            ..resolves(project)?
        })
    };
    let fails_on_new: Resolve = |project| match project.side {
        Side::New => Err(AdapterError {
            message: "No root.".to_owned(),
        }),
        Side::Old => Ok(Resolution {
            coverage: vec![(
                Place::Root("web".to_owned()),
                available(CapabilityName::Semantics),
            )],
            ..Resolution::default()
        }),
    };
    let mut messages = vec![analyze()];
    for side in ["old", "new"] {
        messages.extend(text_file("a.x", side, "a.x", "text"));
    }
    messages.push(end(2));
    let input = lines(&messages);
    let roots = |adapters| -> Vec<(Value, Value, Value)> {
        let messages = answered(adapters, input.clone());
        let records = messages.into_iter().filter(|it| it["type"] == "coverage");
        let roots = records.filter(|it| it["coverage"]["scope"]["kind"] == "root");
        roots
            .map(|it| {
                let coverage = &it["coverage"];
                (
                    it["side"].clone(),
                    coverage["scope"]["path"].clone(),
                    coverage["capabilities"]["semantics"].clone(),
                )
            })
            .collect()
    };
    let lost = "The adapter \"a\" failed to link this side's files.";
    let whole = json!({ "status": "available" });
    assert_eq!(
        roots(vec![fake("a", extracts, fails_on_new)]),
        [
            (json!("old"), json!("web"), whole.clone()),
            (
                json!("new"),
                json!("web"),
                json!({ "status": "unavailable", "reason": lost })
            ),
        ]
    );
    // Another adapter's record of the same root stays, and one it alone names has no gap.
    let both = roots(vec![
        fake("a", extracts, fails_on_new),
        fake("b", extracts, covers),
    ]);
    let on_new: Vec<_> = both.into_iter().filter(|it| it.0 == "new").collect();
    assert_eq!(
        on_new,
        [
            (json!("new"), json!("api"), whole),
            (
                json!("new"),
                json!("web"),
                json!({ "status": "partial", "reason": lost })
            ),
        ]
    );
}

#[test]
fn a_declared_capability_nobody_reports_is_unavailable() {
    let silent: Extract = |_| Ok(Extraction::default());
    let messages = answered(vec![fake("a", silent, resolves)], request(&[("a.x", "")]));
    for name in ["syntax", "semantics", "framework"] {
        assert_eq!(
            capability(&messages, "a.x", name)["status"],
            "unavailable",
            "{name}"
        );
    }
}

#[test]
fn refuses_an_extraction_that_reports_an_undeclared_capability() {
    let extract: Extract = |file| {
        let mut extraction = extracts(file)?;
        extraction
            .coverage
            .push(available(CapabilityName::Framework));
        Ok(extraction)
    };
    let messages = answered(
        vec![fake("a", extract, resolves)],
        request(&[("a.x", "text")]),
    );
    assert_eq!(
        about(&messages, "diagnostic", "a.x")[0]["severity"],
        "error"
    );
    for name in ["syntax", "semantics", "framework"] {
        assert_eq!(
            capability(&messages, "a.x", name)["status"],
            "unavailable",
            "{name}"
        );
    }
}

#[test]
fn a_reason_two_adapters_share_is_given_once() {
    let extract: Extract = |_| {
        Ok(Extraction {
            coverage: vec![CapabilityReport {
                capability: CapabilityName::Syntax,
                status: Capability::Partial(text("One part can't be parsed.")),
            }],
            ..Extraction::default()
        })
    };
    let adapters = vec![fake("a", extract, resolves), fake("b", extract, resolves)];
    let messages = answered(adapters, request(&[("a.x", "text")]));
    let expected = json!({ "status": "partial", "reason": "One part can't be parsed." });
    assert_eq!(capability(&messages, "a.x", "syntax"), &expected);
}

#[test]
fn extracts_a_blob_once_for_each_kind() {
    static CALLS: AtomicUsize = AtomicUsize::new(0);
    let extract: Extract = |file| {
        CALLS.fetch_add(1, Ordering::Relaxed);
        let mut extraction = extracts(file)?;
        extraction.facts.declarations[0].name = text(file.kind);
        Ok(extraction)
    };
    let fails: Extract = |_| {
        CALLS.fetch_add(1, Ordering::Relaxed);
        Err(AdapterError {
            message: "It can't be parsed.".to_owned(),
        })
    };
    let calls_of = |extract, files: &[[Value; 2]]| {
        CALLS.store(0, Ordering::Relaxed);
        let adapter = Fake {
            id: "a",
            kinds: vec![kind("x", &["x"], &[]), kind("y", &["y"], &[])],
            extract,
            resolve: resolves,
        };
        let input = [&[analyze()], files.as_flattened(), &[end(files.len())]].concat();
        let messages = answered(vec![Box::new(adapter)], lines(&input));
        (CALLS.load(Ordering::Relaxed), messages)
    };
    let both_sides = [
        text_file("a", "old", "a.x", "text"),
        text_file("a", "new", "a.x", "text"),
    ];
    let (calls, messages) = calls_of(extract, &both_sides);
    assert_eq!(calls, 1);
    assert_eq!(about(&messages, "facts", "a").len(), 2);

    let two_kinds = [
        text_file("a", "new", "a.x", "text"),
        text_file("b", "new", "b.y", "text"),
    ];
    let (calls, messages) = calls_of(extract, &two_kinds);
    assert_eq!(calls, 2);
    for (file, kind) in [("a", "x"), ("b", "y")] {
        let facts = about(&messages, "facts", file)[0];
        assert_eq!(facts["declarations"][0]["name"], kind);
    }

    // A failure is as final, and each side still says it.
    let (calls, messages) = calls_of(fails, &both_sides);
    assert_eq!(calls, 1);
    assert_eq!(about(&messages, "diagnostic", "a").len(), 2);
}

/// Files are read side by side, with no more text at once than the largest source a parser takes.
#[test]
fn reads_files_side_by_side_within_a_size() {
    const MOST: usize = 2 * 1024 * 1024;
    const CHUNK: usize = 100_000;
    static NOW: AtomicUsize = AtomicUsize::new(0);
    static PEAK: AtomicUsize = AtomicUsize::new(0);
    static PAIRS: AtomicUsize = AtomicUsize::new(0);
    let extract: Extract = |file| {
        let now = NOW.fetch_add(file.text.len(), Ordering::SeqCst) + file.text.len();
        PEAK.fetch_max(now, Ordering::SeqCst);
        PAIRS.fetch_add(usize::from(now > file.text.len()), Ordering::SeqCst);
        thread::sleep(Duration::from_millis(200));
        NOW.fetch_sub(file.text.len(), Ordering::SeqCst);
        extracts(file)
    };
    // Each is over a third of the most, so three at once would be too many.
    let chunks = MOST / 3 / CHUNK + 1;
    let paths = ["a.x", "b.x", "c.x", "d.x", "e.x", "f.x"];
    let mut messages = vec![analyze()];
    for path in paths {
        let data = path[..1].repeat(CHUNK);
        let mut announced = file(path, "new", path);
        announced["blob"] = json!(blob_of(path));
        messages.push(announced);
        messages.extend((0..chunks).map(|n| chunk(path, "new", n, n + 1 == chunks, &data)));
    }
    messages.push(end(paths.len()));
    let answer = answered(vec![fake("a", extract, resolves)], lines(&messages));

    assert_eq!(PEAK.load(Ordering::SeqCst), 2 * chunks * CHUNK);
    assert_eq!(PAIRS.load(Ordering::SeqCst), paths.len() / 2);
    let facts = answer.iter().filter(|it| it["type"] == "facts");
    let order: Vec<_> = facts.map(|it| it["fileId"].as_str().unwrap()).collect();
    assert_eq!(order, paths);
}

#[test]
fn one_text_at_two_paths_gives_equal_facts() {
    let files = [("src/a.x", "text"), ("other/b.x", "text")];
    let messages = answered(vec![fake("a", extracts, resolves)], request(&files));
    let [first, second] = files.map(|(path, _)| {
        let mut facts = about(&messages, "facts", path)[0].clone();
        facts.as_object_mut().unwrap().remove("fileId");
        assert!(!facts.to_string().contains(path), "{facts}");
        facts
    });
    assert_eq!(first, second);
}

#[test]
fn splits_facts_into_lines_that_fit() {
    /// More than one line holds, of each list.
    const COUNT: usize = 20_000;
    let extract: Extract = |file| {
        let mut extraction = extracts(file)?;
        let facts = &mut extraction.facts;
        facts.declarations = vec![facts.declarations[0].clone(); COUNT];
        facts.references = vec![facts.references[0].clone(); COUNT];
        for (n, declaration) in facts.declarations.iter_mut().enumerate() {
            declaration.name = text(&format!("d{n}"));
        }
        for (n, reference) in facts.references.iter_mut().enumerate() {
            reference.name = text(&format!("r{n}"));
        }
        Ok(extraction)
    };
    let resolve: Resolve = |project| {
        let source = &project.files[0];
        let count = source.facts.map_or(0, |facts| facts.references.len());
        edges(
            (0..count)
                .map(|n| link(source.id.clone(), n, ResolvedTarget::Unresolved))
                .collect(),
        )
    };
    let messages = answered(
        vec![fake("a", extract, resolve)],
        request(&[("a.x", "text")]),
    );
    let facts = about(&messages, "facts", "a.x");
    assert!(facts.len() > 3, "{}", facts.len());
    for message in &messages {
        assert!(message.to_string().len() <= Limits::default().line);
    }
    let names = |list: &str, name: fn(&Value) -> &Value| -> Vec<String> {
        let items = facts.iter().flat_map(|it| it[list].as_array().unwrap());
        items
            .map(|it| name(it).as_str().unwrap().to_owned())
            .collect()
    };
    let numbered =
        |letter: &str| -> Vec<String> { (0..COUNT).map(|n| format!("{letter}{n}")).collect() };
    assert_eq!(names("declarations", |it| &it["name"]), numbered("d"));
    assert_eq!(names("references", |it| &it["name"]), numbered("r"));
    let mut linked = names("edges", |it| &it["edge"]["target"]["reference"]);
    let mut expected = numbered("r");
    linked.sort();
    expected.sort();
    assert_eq!(linked, expected);
    for name in ["syntax", "semantics"] {
        assert_eq!(capability(&messages, "a.x", name)["status"], "available");
    }
}

#[test]
fn says_when_a_fact_is_longer_than_a_line() {
    let declares: Extract = |file| {
        let mut extraction = extracts(file)?;
        let mut long = extraction.facts.declarations[0].clone();
        long.name = text(&"n".repeat(Limits::default().line));
        extraction.facts.declarations.insert(0, long);
        Ok(extraction)
    };
    // The reference fits in a line, and its edge repeats the name.
    let refers: Extract = |file| {
        let mut extraction = extracts(file)?;
        extraction.facts.references[0].name = text(&"n".repeat(Limits::default().line / 2));
        Ok(extraction)
    };
    let unresolved: Resolve = |project| {
        edges(vec![link(
            project.files[0].id.clone(),
            0,
            ResolvedTarget::Unresolved,
        )])
    };
    let input = || request(&[("a.x", "text")]);

    let messages = answered(vec![fake("a", declares, resolves)], input());
    let facts = about(&messages, "facts", "a.x");
    assert_eq!(facts.len(), 1);
    assert_eq!(facts[0]["declarations"].as_array().unwrap().len(), 1);
    assert_eq!(facts[0]["references"].as_array().unwrap().len(), 1);
    assert_eq!(
        capability(&messages, "a.x", "syntax"),
        &json!({ "status": "partial", "reason": "Something in this file has a name that is too long to report." })
    );
    assert_eq!(
        capability(&messages, "a.x", "semantics")["status"],
        "available"
    );

    let messages = answered(vec![fake("a", refers, unresolved)], input());
    let facts = about(&messages, "facts", "a.x");
    assert_eq!(facts[0]["references"].as_array().unwrap().len(), 1);
    assert_eq!(facts[0]["edges"], json!([]));
    assert_eq!(
        capability(&messages, "a.x", "syntax")["status"],
        "available"
    );
    assert_eq!(
        capability(&messages, "a.x", "semantics"),
        &json!({ "status": "partial", "reason": "A dependency of this file is too long to report." })
    );
}

/// An output that panics.
struct Breaks;

impl Write for Breaks {
    fn write(&mut self, _: &[u8]) -> io::Result<usize> {
        panic!("the output broke")
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[test]
fn a_panic_outside_an_adapter_ends_a_request_whose_input_stays_open() {
    // Held to the end of the test, so the input never closes.
    let (_open, completed) = mpsc::channel();
    let input = CancelsLate {
        request: Cursor::new(request(&[("a", "")])),
        cancel: Cursor::new(String::new()),
        completed,
    };
    // On a thread of its own, since an engine that misses the panic never returns.
    let (sender, stopped) = mpsc::channel();
    std::thread::spawn(move || {
        let registry = Registry::new(vec![]).unwrap();
        let _ = sender.send(serve(
            BufReader::new(input),
            Breaks,
            registry,
            Limits::default(),
        ));
    });
    let result = stopped
        .recv_timeout(Duration::from_secs(5))
        .expect("it missed the panic");
    assert_eq!(
        result.unwrap_err().to_string(),
        "The engine stopped unexpectedly."
    );
}

#[test]
fn a_silent_adapter_keeps_another_one_from_reading_as_the_whole_answer() {
    let silent: Extract = |_| Ok(Extraction::default());
    let adapters = vec![fake("a", silent, resolves), fake("b", extracts, resolves)];
    let messages = answered(adapters, request(&[("a.x", "text")]));
    let syntax = capability(&messages, "a.x", "syntax");
    assert_eq!(syntax["status"], "partial");
    assert!(
        syntax["reason"].as_str().unwrap().contains("\"a\""),
        "{syntax}"
    );
}

#[test]
fn a_resolution_cannot_make_a_failed_file_available() {
    let fails: Extract = |_| {
        Err(AdapterError {
            message: "It can't be parsed.".to_owned(),
        })
    };
    let resolve: Resolve = |project| {
        let place = Place::File(project.files[0].id.clone());
        Ok(Resolution {
            coverage: vec![(place, available(CapabilityName::Semantics))],
            ..Resolution::default()
        })
    };
    let messages = answered(vec![fake("a", fails, resolve)], request(&[("a.x", "text")]));
    let semantics = capability(&messages, "a.x", "semantics");
    assert_eq!(semantics["status"], "unavailable");
}

#[test]
fn an_edge_has_one_id_on_both_sides() {
    let mut messages = vec![analyze()];
    for side in ["old", "new"] {
        messages.extend(text_file("a", side, "a.x", side));
    }
    messages.push(end(2));
    let messages = answered(vec![fake("a", extracts, links)], lines(&messages));
    let facts = about(&messages, "facts", "a");
    let ids = [0, 1].map(|side| &facts[side]["edges"][0]["edge"]["id"]);
    assert_eq!([&facts[0]["side"], &facts[1]["side"]], ["old", "new"]);
    assert!(ids[0].is_string());
    assert_eq!(ids[0], ids[1]);
}

#[test]
fn a_file_name_wins_over_an_extension_and_a_longer_extension_over_a_shorter_one() {
    let extract: Extract = |file| {
        let mut extraction = extracts(file)?;
        extraction.facts.declarations[0].name = text(file.kind);
        Ok(extraction)
    };
    let adapter = Fake {
        id: "a",
        kinds: vec![
            kind("types", &["d.ts"], &[]),
            kind("code", &["TS"], &[]),
            kind("config", &["json"], &["base.ts"]),
        ],
        extract,
        resolve: resolves,
    };
    let paths = [
        ("src/a.ts", Some("code")),
        ("src/a.test.Ts", Some("code")),
        ("src/a.d.ts", Some("types")),
        ("src/base.ts", Some("config")),
        ("src/BASE.ts", Some("code")),
        ("src.ts/a", None),
        ("ts", None),
        ("a.mts", None),
    ];
    let files: Vec<_> = paths.iter().map(|(path, _)| (*path, "text")).collect();
    let messages = answered(vec![Box::new(adapter)], request(&files));
    for (path, kind) in paths {
        let facts = about(&messages, "facts", path);
        let found = facts.first().map(|facts| &facts["declarations"][0]["name"]);
        assert_eq!(found, kind.map(|kind| json!(kind)).as_ref(), "{path}");
    }
}

#[test]
fn refuses_adapters_that_cannot_run_together() {
    let refused = |adapters| Registry::new(adapters).err().unwrap();
    let error = refused(vec![
        fake("a", extracts, resolves),
        fake("a", extracts, resolves),
    ]);
    assert_eq!(error, RegistryError::DuplicateId(id("a")));
    let error = refused(vec![fake("mergemap-engine", extracts, resolves)]);
    assert_eq!(error, RegistryError::DuplicateId(id("mergemap-engine")));

    for (kinds, pattern) in [
        (vec![kind("a", &["ts"], &[]), kind("b", &["TS"], &[])], "ts"),
        (
            vec![kind("a", &[], &["x.json"]), kind("b", &[], &["x.json"])],
            "x.json",
        ),
    ] {
        let adapter = Fake {
            id: "a",
            kinds,
            extract: extracts,
            resolve: resolves,
        };
        let expected = RegistryError::AmbiguousKind {
            adapter: id("a"),
            pattern: pattern.to_owned(),
        };
        assert_eq!(refused(vec![Box::new(adapter)]), expected);
    }
}

/// The failure of an input with no adapter, or nothing when it's answered.
fn failure(limits: Limits, input: String) -> Option<String> {
    let (messages, failure) = answer(vec![], limits, input);
    let last = messages.last().unwrap();
    match &failure {
        Some(failure) => assert_eq!(last["message"], json!(failure)),
        None => assert_eq!(last["type"], "complete"),
    }
    failure
}

#[test]
fn refuses_over_a_limit() {
    let limits = Limits::default();
    let refusal = |name: &str, limit: usize| Some((format!("{name} limit"), limit.to_string()));
    let assert_refused = |found: Option<String>, expected: Option<(String, String)>| {
        let (name, limit) = expected.unwrap();
        let found = found.expect(&name);
        assert!(found.contains(&name) && found.contains(&limit), "{found}");
    };

    let line = |length: usize| {
        let mut message = end(0);
        message["later"] = json!("");
        let padding = length - message.to_string().len();
        message["later"] = json!("x".repeat(padding));
        assert_eq!(message.to_string().len(), length);
        lines(&[analyze(), message])
    };
    assert_eq!(failure(limits, line(limits.line)), None);
    assert_refused(
        failure(limits, line(limits.line + 1)),
        refusal("line", limits.line),
    );

    // Two bytes to a character, since the limit counts bytes.
    let full = "é".repeat(limits.chunk / 2);
    assert_eq!(failure(limits, request(&[("a", &full)])), None);
    let over = request(&[("a", &format!("{full}x"))]);
    assert_refused(failure(limits, over), refusal("chunk", limits.chunk));

    let of_file = |extra: Option<&str>| {
        let chunks = limits.file / limits.chunk;
        let mut messages = vec![analyze(), file("a", "new", "a")];
        for index in 0..chunks {
            let last = extra.is_none() && index + 1 == chunks;
            messages.push(chunk("a", "new", index, last, &full));
        }
        messages.extend(extra.map(|data| chunk("a", "new", chunks, true, data)));
        messages.push(end(1));
        lines(&messages)
    };
    assert_eq!(failure(limits, of_file(None)), None);
    assert_refused(
        failure(limits, of_file(Some("x"))),
        refusal("file", limits.file),
    );

    let input = request(&[("a", "text"), ("b", "text")]);
    let of_request = |request| Limits { request, ..limits };
    assert_eq!(failure(of_request(input.len()), input.clone()), None);
    let under = input.len() - 1;
    assert_refused(
        failure(of_request(under), input.clone()),
        refusal("request", under),
    );

    let of_files = |files| Limits { files, ..limits };
    assert_eq!(failure(of_files(2), input.clone()), None);
    assert_refused(failure(of_files(1), input), refusal("file count", 1));
}

#[test]
fn the_schema_quotes_the_limits() {
    let schema = include_str!("../../../packages/contracts/schemas/analyzer-message.schema.json");
    let Limits {
        line,
        chunk,
        file,
        request,
        files,
        indexes,
    } = Limits::default();
    for quoted in [
        format!("({line} bytes)"),
        format!("({chunk} bytes)"),
        format!("({file} bytes)"),
        format!("({request} bytes)"),
        format!("({indexes} bytes)"),
        format!("at most {files},"),
    ] {
        assert!(schema.contains(&quoted), "{quoted}");
    }
}

#[test]
fn refuses_a_message_out_of_place() {
    let mut other_request = end(0);
    other_request["requestId"] = json!("other");
    let complete = json!({ "type": "complete", "requestId": "r", "analyzers": [] });
    let twice = [file("a", "new", "a"), chunk("a", "new", 0, true, "")];
    let again = [file("a", "new", "b"), chunk("a", "new", 0, true, "")];
    let same_path = [file("b", "new", "a"), chunk("b", "new", 0, true, "")];
    for (messages, reason) in [
        (vec![other_request], "another request"),
        (vec![complete], "out of order"),
        (vec![analyze()], "out of order"),
        ([twice.clone(), again].concat(), "a second time"),
        ([twice, same_path].concat(), "at a path another file"),
    ] {
        let input = lines(&[&[analyze()], &messages[..], &[end(2)]].concat());
        let found = failure(Limits::default(), input).unwrap();
        assert!(found.contains(reason), "{found}");
    }
    let first = failure(Limits::default(), lines(&[end(0)])).unwrap();
    assert!(first.contains("`analyze`"), "{first}");
}

#[test]
fn acts_only_on_its_own_cancel_after_the_end() {
    let spin: Extract = |_| loop {
        std::thread::park();
    };
    let whole = request(&[("a.x", "")]);
    let too_long = "x".repeat(Limits::default().line * 2);
    let other = json!({ "type": "cancel", "requestId": "other" });
    let cancel = json!({ "type": "cancel", "requestId": "r" });
    let ignored = format!("{whole}oops\n{too_long}\n{}", lines(&[other, end(7)]));

    // Slow enough for the lines after `end` to be read before the answer.
    let slow: Extract = |file| {
        std::thread::sleep(Duration::from_millis(200));
        extracts(file)
    };
    answered(vec![fake("a", slow, resolves)], ignored.clone());
    let input = format!("{ignored}{}", lines(&[cancel]));
    let (messages, failure) = answer(vec![fake("a", spin, resolves)], Limits::default(), input);
    assert_eq!(failure.unwrap(), "The request was cancelled.");
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["type"], "failed");
}

#[test]
fn acts_on_a_cancel_after_more_input_than_a_request_holds() {
    let spin: Extract = |_| loop {
        std::thread::park();
    };
    let whole = request(&[("a.x", "")]);
    let limits = Limits {
        request: whole.len(),
        ..Limits::default()
    };
    let cancel = json!({ "type": "cancel", "requestId": "r" });
    let input = format!("{whole}oops\n{}", lines(&[cancel]));
    // On a thread of its own, since an engine that misses the cancel never returns.
    let (sender, stopped) = mpsc::channel();
    std::thread::spawn(move || {
        let (_, failure) = answer(vec![fake("a", spin, resolves)], limits, input);
        let _ = sender.send(failure);
    });
    let failure = stopped
        .recv_timeout(Duration::from_secs(5))
        .expect("it missed the cancel");
    assert_eq!(failure.unwrap(), "The request was cancelled.");
}

/// An input that gives its last lines only once the output is complete.
struct CancelsLate {
    request: Cursor<String>,
    cancel: Cursor<String>,
    completed: Receiver<()>,
}

impl Read for CancelsLate {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        match self.request.read(buffer)? {
            0 => {
                // The second wait finds the output gone, or nothing more to wait for.
                let _ = self.completed.recv();
                self.cancel.read(buffer)
            }
            count => Ok(count),
        }
    }
}

/// An output that is slow to finish, so the cancel overtakes the news of the answer.
struct FinishesSlowly {
    written: Written,
    completed: Sender<()>,
}

impl Write for FinishesSlowly {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.written.write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        let _ = self.completed.send(());
        std::thread::sleep(Duration::from_millis(100));
        Ok(())
    }
}

#[test]
fn a_cancel_after_complete_changes_nothing() {
    let (sender, completed) = mpsc::channel();
    let cancel = json!({ "type": "cancel", "requestId": "r" });
    let input = CancelsLate {
        request: Cursor::new(request(&[("a", "")])),
        cancel: Cursor::new(lines(&[cancel])),
        completed,
    };
    let written = Written::default();
    let output = FinishesSlowly {
        written: written.clone(),
        completed: sender,
    };
    let registry = Registry::new(vec![]).unwrap();
    serve(BufReader::new(input), output, registry, Limits::default()).unwrap();
    let written = String::from_utf8(written.0.lock().unwrap().clone()).unwrap();
    assert!(
        written.lines().last().unwrap().contains("\"complete\""),
        "{written}"
    );
}

/// An output whose caller has gone.
struct Closed;

impl Write for Closed {
    fn write(&mut self, _: &[u8]) -> io::Result<usize> {
        Err(io::ErrorKind::BrokenPipe.into())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[test]
fn fails_when_its_output_is_closed() {
    let registry = Registry::new(vec![]).unwrap();
    let input = Cursor::new(request(&[("a", "")]));
    let failure = serve(input, Closed, registry, Limits::default()).unwrap_err();
    assert_eq!(
        failure.to_string(),
        "The output can't be written: broken pipe."
    );
}
