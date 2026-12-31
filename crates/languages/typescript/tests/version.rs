//! The adapter's version follows its rules, its parser and its grammars.

#[path = "../../core/fingerprint.rs"]
mod fingerprint;
#[path = "../version.rs"]
mod version;

use std::{fs, path::PathBuf};

use mergemap_language_core::LanguageAnalyzer;
use mergemap_language_typescript::TypeScript;
use version::CRATES;

/// The files that decide the version, in a folder of the test's own.
const INPUTS: [&str; 5] = [
    "crates/languages/typescript/Cargo.toml",
    "crates/languages/typescript/src/facts.rs",
    "crates/parsers/tree-sitter/Cargo.toml",
    "crates/parsers/tree-sitter/src/lib.rs",
    "Cargo.lock",
];

#[test]
fn every_input_moves_the_version() {
    let root = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("adapter-version");
    let write = |path: &str, content: &str| {
        let path = root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    };
    for path in INPUTS {
        write(path, "# one\n");
    }
    let fingerprint = || fingerprint::fingerprint(&root, &CRATES).unwrap();
    let mut seen = vec![fingerprint()];
    for path in INPUTS {
        write(path, "# changed\n");
        let next = fingerprint();
        assert!(!seen.contains(&next), "{path}");
        seen.push(next);
    }
    assert_eq!(fingerprint::inputs(&CRATES).len(), 5);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn the_adapter_reports_the_fingerprint_of_its_sources() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let expected = fingerprint::fingerprint(&root, &CRATES).unwrap();
    let version = TypeScript::default().descriptor().version;
    assert_eq!(version.as_str(), format!("0.0.0+{expected}"));
}
