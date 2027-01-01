//! The adapters that ship, together in one request: what one of them does never costs the other.

use std::{
    collections::BTreeMap,
    env, fs,
    io::{self, Cursor, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};

use mergemap_contracts::PROTOCOL_VERSION;
use mergemap_engine::{Limits, Registry, serve};
use mergemap_language_core::{
    AdapterError, Descriptor, Extraction, LanguageAnalyzer, ProjectIndex, Resolution, SourceFile,
};
use mergemap_language_python::Python;
use mergemap_language_typescript::TypeScript;
use serde_json::{Value, json};

/// An adapter that ships, whose linking fails.
struct Unlinked<A>(A);

impl<A: LanguageAnalyzer> LanguageAnalyzer for Unlinked<A> {
    fn descriptor(&self) -> Descriptor {
        self.0.descriptor()
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        self.0.extract(file)
    }

    fn resolve(&self, _: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        Err(AdapterError {
            message: "It broke.".to_owned(),
        })
    }
}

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

/// The engine's whole answer about the head of a small repository.
fn answer(adapters: Vec<Box<dyn LanguageAnalyzer>>, files: &[(&str, &str)]) -> String {
    let id = "req_1";
    let mut lines = vec![json!({
        "type": "analyze", "requestId": id, "protocolVersion": PROTOCOL_VERSION,
        "base": "a".repeat(40), "head": "b".repeat(40),
    })];
    for (position, (path, text)) in files.iter().enumerate() {
        lines.push(json!({
            "type": "file", "requestId": id, "fileId": path, "side": "new", "path": path,
            "blob": format!("{position:040x}"), "content": "text",
        }));
        lines.push(json!({
            "type": "source", "requestId": id, "fileId": path, "side": "new", "index": 0,
            "last": true, "data": text,
        }));
    }
    lines.push(json!({ "type": "end", "requestId": id, "files": files.len() }));
    let input: String = lines.iter().map(|line| format!("{line}\n")).collect();
    let output = Written::default();
    let registry = Registry::new(adapters).unwrap();
    serve(
        Cursor::new(input),
        output.clone(),
        registry,
        Limits::default(),
    )
    .unwrap();
    let bytes = output.0.lock().unwrap().clone();
    String::from_utf8(bytes).unwrap()
}

fn shipped() -> Vec<Box<dyn LanguageAnalyzer>> {
    vec![Box::new(Python::default()), Box::new(TypeScript::default())]
}

fn messages(answer: &str) -> Vec<Value> {
    let lines = answer.lines();
    lines
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

/// The edges and the coverage of each file, and the coverage of each root under `root <path>`.
fn results(answer: &str) -> BTreeMap<String, Vec<Value>> {
    let mut found: BTreeMap<String, Vec<Value>> = BTreeMap::new();
    for message in messages(answer) {
        let scope = &message["coverage"]["scope"];
        let (name, result) = if message["type"] == "facts" {
            (message["fileId"].as_str(), &message["edges"])
        } else if message["type"] == "coverage" {
            let path = scope["path"].as_str().map(|path| format!("root {path}"));
            if let Some(path) = path {
                let capabilities = message["coverage"]["capabilities"].clone();
                found.entry(path).or_default().push(capabilities);
                continue;
            }
            (scope["fileId"].as_str(), &message["coverage"])
        } else {
            continue;
        };
        let results = found.entry(name.unwrap().to_owned()).or_default();
        results.push(result.clone());
    }
    found
}

const BOTH: [(&str, &str); 8] = [
    ("main.py", "import shop.cart\nfrom .gone import x\n"),
    ("shop/__init__.py", ""),
    ("shop/cart.py", ""),
    ("web/tsconfig.json", "{}"),
    ("web/a.ts", "import './b';\nimport './gone';\n"),
    ("web/b.ts", "export {};\n"),
    ("api/pyproject.toml", "[project]\n"),
    ("api/run.py", "from . import gone\n"),
];

#[test]
fn a_failed_adapter_costs_the_other_nothing() {
    let whole = results(&answer(shipped(), &BOTH));
    let no_python = answer(
        vec![
            Box::new(Unlinked(Python::default())),
            Box::new(TypeScript::default()),
        ],
        &BOTH,
    );
    let no_typescript = answer(
        vec![
            Box::new(Python::default()),
            Box::new(Unlinked(TypeScript::default())),
        ],
        &BOTH,
    );
    for (answer, kept, lost) in [
        (
            no_python,
            ["web/a.ts", "web/b.ts", "web/tsconfig.json", "root web"],
            "main.py",
        ),
        (
            no_typescript,
            ["main.py", "shop/cart.py", "api/run.py", "root api"],
            "web/a.ts",
        ),
    ] {
        let found = results(&answer);
        for name in kept {
            assert!(whole.contains_key(name), "{name}");
            assert_eq!(found[name], whole[name], "{name}");
        }
        assert_ne!(found[lost], whole[lost], "{lost}");
    }
}

#[test]
fn a_shared_root_counts_both_languages() {
    let semantics = |files: &[(&str, &str)]| {
        let found = results(&answer(shipped(), files));
        let [root] = &found["root "][..] else {
            panic!("{found:?}");
        };
        root["semantics"].clone()
    };
    for (typescript, expected) in [
        (
            "import './gone';\n",
            "1 unresolved reference in Python files. 1 unresolved reference.",
        ),
        (
            "import './gone';\nimport './lost';\n",
            "1 unresolved reference in Python files. 2 unresolved references.",
        ),
    ] {
        let files = [("a.py", "from .gone import x\n"), ("a.ts", typescript)];
        let expected = json!({ "status": "partial", "reason": expected });
        assert_eq!(semantics(&files), expected);
    }
}

#[test]
fn runs_nothing_of_the_project() {
    let folder = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("runs-nothing");
    fs::create_dir_all(&folder).unwrap();
    let trace = folder.join("trace");
    let program = format!("open({trace:?}, 'w').write('ran')\n");
    let files = [
        ("setup.py", program.as_str()),
        ("conftest.py", program.as_str()),
        ("app/__init__.py", program.as_str()),
        ("main.py", "import app, setup\n"),
        (
            "pyproject.toml",
            "[build-system]\nbuild-backend = 'setup'\n",
        ),
    ];
    let found = results(&answer(shipped(), &files));
    assert_eq!(found["main.py"][0].as_array().unwrap().len(), 2);
    assert!(!trace.exists());
    fs::remove_dir_all(folder).unwrap();
}

#[test]
fn two_runs_give_the_same_bytes() {
    let first = answer(shipped(), &BOTH);
    assert!(first.contains("shop/cart.py"));
    for _ in 0..5 {
        assert_eq!(answer(shipped(), &BOTH), first);
    }
}
