//! What a hostile source can't do. A test that overflowed a stack would end the whole test process.

use std::{
    thread,
    time::{Duration, Instant},
};

use mergemap_parser_tree_sitter::{Language, Limits, ParseError, Source, Tree};

/// How far past its limit a parse can end, since Tree-sitter looks at the clock only now and then.
const SLACK: Duration = Duration::from_secs(10);

fn typescript() -> Language {
    tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into()
}

fn parse(text: &str, limits: Limits) -> Result<Tree, ParseError> {
    Source::new(text, limits)?.parse(&typescript())
}

#[test]
fn hostile_sources_end_no_process() {
    let limits = Limits::default();
    let mut open_objects = "{a:".repeat(limits.size / 3 + 1);
    open_objects.truncate(limits.size);
    let sources = [
        (
            "nested arrays",
            format!("x={}1{}", "[".repeat(100_000), "]".repeat(100_000)),
        ),
        (
            "nested calls",
            format!("{}1{}", "f(".repeat(100_000), ")".repeat(100_000)),
        ),
        ("open objects up to the size limit", open_objects),
        ("operators with no operand", "!,".repeat(16_000)),
        ("open type arguments", "a<".repeat(100_000)),
    ];
    // Together, since some of them take all of their time.
    thread::scope(|threads| {
        for (name, text) in &sources {
            threads.spawn(move || {
                let started = Instant::now();
                let parsed = parse(text, limits);
                let took = started.elapsed();
                assert!(took < limits.time + SLACK, "{name} took {took:?}");
                assert!(
                    matches!(parsed, Ok(_) | Err(ParseError::TooSlow { .. })),
                    "{name}: {parsed:?}"
                );
            });
        }
    });
}

#[test]
fn a_source_over_the_size_limit_has_no_tree() {
    let limits = Limits {
        size: 10,
        ..Limits::default()
    };
    assert!(parse("0123456789", limits).is_ok());
    let error = parse("0123456789;", limits).unwrap_err();
    assert_eq!(
        error.to_string(),
        "It's too large to parse: the limit is 10 bytes."
    );
}

#[test]
fn a_parse_stops_at_the_time_limit() {
    let limits = Limits {
        time: Duration::from_millis(100),
        ..Limits::default()
    };
    // Alone, it takes far longer than the limit.
    let error = parse(&"!,".repeat(16_000), limits).unwrap_err();
    assert_eq!(
        error.to_string(),
        "It takes too long to parse: the limit is 0.1 s."
    );
}

#[test]
fn the_parts_of_a_source_share_its_time() {
    let limits = Limits {
        time: Duration::from_millis(100),
        ..Limits::default()
    };
    let slow = "!,".repeat(16_000);
    let text = format!("{slow}\nf()");
    let source = Source::new(&text, limits).unwrap();
    let language = typescript();
    assert!(source.parse_part(&language, 0..slow.len()).is_err());
    let rest = source.parse_part(&language, slow.len()..text.len());
    assert!(matches!(rest, Err(ParseError::TooSlow { .. })));
}

#[test]
fn a_part_keeps_its_place_in_the_whole() {
    let text = "é <\r\n  f()\n>";
    let start = text.find("f()").unwrap();
    let source = Source::new(text, Limits::default()).unwrap();
    let tree = source.parse_part(&typescript(), start..start + 3).unwrap();
    let call = tree.root_node().named_child(0).unwrap();
    assert!(!tree.root_node().has_error());
    assert_eq!(&text[call.byte_range()], "f()");
    assert_eq!(
        (call.start_position().row, call.start_position().column),
        (1, 2)
    );
}
