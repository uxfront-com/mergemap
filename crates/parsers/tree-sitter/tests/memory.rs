//! Alone in its file, since it reads the memory of the whole test process.

use std::process::{self, Command};

use mergemap_parser_tree_sitter::{Limits, ParseError, Source};

/// The MiB this process holds.
fn held() -> usize {
    let pid = process::id().to_string();
    let output = Command::new("ps")
        .args(["-o", "rss=", "-p", &pid])
        .output()
        .unwrap();
    let kibibytes: usize = str::from_utf8(&output.stdout)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    kibibytes / 1024
}

#[test]
fn refused_parses_give_their_memory_back() {
    let language = tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into();
    let limits = Limits {
        memory: 16 * 1024 * 1024,
        ..Limits::default()
    };
    let hostile = format!("x={}c", "a<b,".repeat(2_000));
    let before = held();
    for _ in 0..100 {
        let parsed = Source::new(&hostile, limits).unwrap().parse(&language);
        assert!(matches!(parsed, Err(ParseError::TooMuchMemory { .. })));
    }
    // A hundred that kept theirs would hold 1,600 MiB.
    let after = held();
    assert!(after < before + 400, "{before} MiB, then {after} MiB");
    assert!(Source::new("f()", limits).unwrap().parse(&language).is_ok());
}
