//! The engine's version follows the sources that decide its answers.

#[path = "../../languages/core/fingerprint.rs"]
mod fingerprint;
#[path = "../version.rs"]
mod version;

use std::{fs, path::PathBuf};

use fingerprint::{digest, fingerprint};
use version::CRATES;

/// A folder with the inputs of the fingerprint, removed when the test ends.
struct Sources(PathBuf);

impl Sources {
    fn new(name: &str) -> Self {
        let root = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(name);
        // What a run that was stopped left behind.
        let _ = fs::remove_dir_all(&root);
        let sources = Self(root);
        for name in [
            "contracts",
            "engine",
            "frameworks",
            "languages/core",
            "parsers/scip",
        ] {
            sources.write(&format!("crates/{name}/Cargo.toml"), "[package]\n");
            sources.write(&format!("crates/{name}/src/lib.rs"), "// one\n");
        }
        sources.write("crates/engine/src/deep/part.rs", "// two\n");
        sources.write("Cargo.lock", "version = 4\n");
        sources
    }

    fn write(&self, path: &str, content: &str) {
        let path = self.0.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn fingerprint(&self) -> String {
        fingerprint(&self.0, &CRATES).unwrap()
    }
}

impl Drop for Sources {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn an_equal_copy_has_the_same_fingerprint() {
    let first = Sources::new("copy-first").fingerprint();
    assert_eq!(first, Sources::new("copy-second").fingerprint());
    assert_eq!(first.len(), 16);
    assert!(first.bytes().all(|byte| byte.is_ascii_hexdigit()));
}

#[test]
fn every_changed_input_gives_another_fingerprint() {
    let sources = Sources::new("changed");
    let mut seen = vec![sources.fingerprint()];
    for path in [
        "crates/contracts/Cargo.toml",
        "crates/contracts/src/lib.rs",
        "crates/engine/Cargo.toml",
        "crates/engine/src/lib.rs",
        "crates/engine/src/deep/part.rs",
        "crates/frameworks/Cargo.toml",
        "crates/frameworks/src/lib.rs",
        "crates/languages/core/Cargo.toml",
        "crates/languages/core/src/lib.rs",
        "crates/parsers/scip/Cargo.toml",
        "crates/parsers/scip/src/lib.rs",
        "Cargo.lock",
    ] {
        sources.write(path, "# changed\n");
        let next = sources.fingerprint();
        assert!(!seen.contains(&next), "{path}");
        seen.push(next);
    }
}

#[test]
fn an_added_and_a_renamed_source_each_give_another_fingerprint() {
    let sources = Sources::new("added");
    let before = sources.fingerprint();
    sources.write("crates/engine/src/added.rs", "");
    let added = sources.fingerprint();
    assert_ne!(before, added);

    let folder = sources.0.join("crates/engine/src");
    // It stays the first file of its folder, so only its path can tell the two apart.
    fs::rename(folder.join("added.rs"), folder.join("again.rs")).unwrap();
    let renamed = sources.fingerprint();
    assert_ne!(added, renamed);

    fs::remove_file(folder.join("again.rs")).unwrap();
    assert_eq!(before, sources.fingerprint());
}

#[test]
fn the_order_a_disk_lists_its_files_in_changes_nothing() {
    let sources = Sources::new("order");
    let files = ["Cargo.lock", "crates/engine/src/lib.rs"].map(PathBuf::from);
    let mut reversed = files.to_vec();
    reversed.reverse();
    let first = digest(&sources.0, files.to_vec()).unwrap();
    assert_eq!(first, digest(&sources.0, reversed).unwrap());
}

#[test]
fn a_file_that_decides_no_answer_leaves_the_fingerprint_alone() {
    let sources = Sources::new("other");
    let before = sources.fingerprint();
    sources.write("crates/engine/tests/serve.rs", "// a test\n");
    sources.write("crates/engine/src/.lib.rs.swp", "an editor's file");
    sources.write("crates/cli/src/main.rs", "// the streams\n");
    sources.write("crates/languages/toy/src/lib.rs", "// an adapter\n");
    assert_eq!(before, sources.fingerprint());
}

#[test]
fn a_missing_input_is_an_error() {
    let sources = Sources::new("missing");
    fs::remove_file(sources.0.join("Cargo.lock")).unwrap();
    assert!(fingerprint(&sources.0, &CRATES).is_err());
}
