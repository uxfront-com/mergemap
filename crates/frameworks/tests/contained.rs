//! The detector reads what it's handed and nothing else, whatever a specification points to.

use std::{fs, path::Path};

use mergemap_frameworks::{File, Reading, detect};
use mergemap_language_core::{Capability, Id};

/// What would let it reach a file, a server, a process or the machine's settings.
const OUTSIDE: [&str; 4] = ["fs", "net", "process", "env"];

/// Whether a source names one of those modules, alone or in a group like `std::{fs, fmt}`.
fn reaches_outside(source: &str) -> bool {
    source.split("std::").skip(1).any(|after| {
        let group = after.strip_prefix('{').map(|rest| {
            let end = rest.find("};").unwrap_or(rest.len());
            &rest[..end]
        });
        let mut names = group
            .unwrap_or(after)
            .split(|it: char| !it.is_alphanumeric());
        match group {
            Some(_) => names.any(|name| OUTSIDE.contains(&name)),
            None => names.next().is_some_and(|name| OUTSIDE.contains(&name)),
        }
    })
}

#[test]
fn no_source_reaches_outside() {
    for source in [
        "use std::fs;",
        "std::net::lookup()",
        "use std::{\n fmt,\n env,\n};",
    ] {
        assert!(reaches_outside(source), "{source}");
    }
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut read = 0;
    for entry in fs::read_dir(folder).unwrap() {
        let path = entry.unwrap().path();
        let source = fs::read_to_string(&path).unwrap();
        assert!(!reaches_outside(&source), "{}", path.display());
        read += 1;
    }
    assert!(read > 1);
}

#[test]
fn a_ref_to_a_url_is_a_part_that_was_not_read() {
    let text = "openapi: 3.1.0\npaths:\n  /jobs:\n    $ref: http://127.0.0.1:9/jobs.yaml\n";
    let reading = Reading::of(text);
    let id = Id::try_from("openapi.yaml").unwrap();
    let side = [File {
        id: &id,
        path: "openapi.yaml",
        facts: None,
        is_whole: false,
        reading: Some(&reading),
    }];
    let [_, new] = detect(&[], &side).unwrap();
    let Some(Capability::Partial(reason)) = &new[0].framework else {
        panic!("{new:?}");
    };
    assert_eq!(reason.as_str(), "Some of its paths are in other documents.");
}
