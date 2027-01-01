//! What the engine takes from a SCIP index and what it refuses, over an adapter for a made-up
//! language: `name()` is a call, and `"./b.x"` an import that the adapter links to nothing. With a
//! `?` after it, the adapter takes a guess at `b.x`.

#[path = "../../parsers/scip/tests/encode/mod.rs"]
mod encode;

use std::{
    io::{self, Cursor, Write},
    sync::{Arc, Mutex},
};

use encode::{DEFINES, UNSET, USES, UTF8, bytes, document, occurrence};
use mergemap_engine::{Limits, Registry, RegistryError, serve};
use mergemap_language_core::{
    AdapterError, ByteSpan, Capability, CapabilityName, CapabilityReport, DependencyEdgeKind,
    Descriptor, Extraction, FileFacts, FileKind, Id, LanguageAnalyzer, ProjectIndex, Reference,
    ReferenceKind, Resolution, ResolvedEdge, ResolvedTarget, SourceFile, Text,
};
use serde_json::{Value, json};

struct Made(&'static str);

impl LanguageAnalyzer for Made {
    fn descriptor(&self) -> Descriptor {
        Descriptor {
            id: Id::try_from(self.0).unwrap(),
            version: Text::try_from("1").unwrap(),
            kinds: vec![FileKind {
                id: "x".to_owned(),
                extensions: vec!["x".to_owned()],
                filenames: vec![],
            }],
            capabilities: vec![CapabilityName::Syntax, CapabilityName::Semantics],
        }
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        let find = |mark: &str, kind: ReferenceKind| {
            let of = move |(end, _): (usize, &str)| {
                let before = &file.text[..end];
                let start = before.rfind([' ', '\n']).map_or(0, |at| at + 1);
                Reference {
                    name: Text::try_from(&file.text[start..end]).unwrap(),
                    kind,
                    span: ByteSpan {
                        start: u32::try_from(start).unwrap(),
                        end: u32::try_from(end).unwrap(),
                    },
                }
            };
            file.text.match_indices(mark).map(of).collect::<Vec<_>>()
        };
        let references = [
            find("()", ReferenceKind::Call),
            find(";", ReferenceKind::Import),
        ];
        let report = |capability| CapabilityReport {
            capability,
            status: Capability::Available,
        };
        Ok(Extraction {
            facts: FileFacts {
                references: references.concat(),
                ..FileFacts::default()
            },
            diagnostics: vec![],
            coverage: vec![
                report(CapabilityName::Syntax),
                report(CapabilityName::Semantics),
            ],
        })
    }

    fn resolve(&self, project: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        let mut edges = Vec::new();
        for file in project.files {
            let references = file.facts.map_or(&[][..], |facts| &facts.references);
            for (reference, it) in references.iter().enumerate() {
                if it.kind == ReferenceKind::Import {
                    let guessed = project.files.iter().find(|file| file.path == "b.x");
                    edges.push(ResolvedEdge {
                        source: file.id.clone(),
                        reference,
                        kind: DependencyEdgeKind::Imports,
                        target: match guessed {
                            Some(b) if it.name.ends_with('?') => {
                                ResolvedTarget::Candidate(b.id.clone())
                            }
                            _ => ResolvedTarget::Unresolved,
                        },
                    });
                }
            }
        }
        Ok(Resolution {
            edges,
            ..Resolution::default()
        })
    }
}

const BASE: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HEAD: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const OTHER: &str = "cccccccccccccccccccccccccccccccccccccccc";

const A: &str = "import \"./b.x\";\nsow() sow()\n";
const B: &str = "sow\n";
const SOW: &str = "m . . . `b.x`/sow().";
const FILE_B: &str = "m . . . `b.x`/";

/// Where `a.x` calls `sow` and imports `b.x`.
fn uses_of_b() -> Vec<Vec<u8>> {
    vec![
        occurrence(&[0, 7, 14], USES, FILE_B),
        occurrence(&[1, 0, 3], USES, SOW),
        occurrence(&[1, 6, 9], USES, SOW),
    ]
}

/// The document that defines `sow`, at a path.
fn definer(path: &str) -> Vec<u8> {
    let defined = [
        occurrence(&[0, 0, 0], DEFINES, FILE_B),
        occurrence(&[0, 0, 3], DEFINES, SOW),
    ];
    document(path, UTF8, &defined)
}

/// The index of `a.x` and `b.x`.
fn right() -> Vec<u8> {
    [document("a.x", UTF8, &uses_of_b()), definer("b.x")].concat()
}

fn base64(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::new();
    for group in bytes.chunks(3) {
        let at = |index| u32::from(group.get(index).copied().unwrap_or(0));
        let bits = at(0) << 16 | at(1) << 8 | at(2);
        for digit in 0..4 {
            let value = (bits >> (18 - 6 * digit)) & 63;
            let is_padding = digit > group.len();
            text.push(if is_padding {
                '='
            } else {
                char::from(DIGITS[value as usize])
            });
        }
    }
    text
}

fn announced(name: &str, commit: Option<&str>, content: &str) -> Value {
    json!({ "type": "index", "requestId": "r", "name": name, "commit": commit, "content": content })
}

fn chunk(index: usize, last: bool, data: &str) -> Value {
    json!({ "type": "chunk", "requestId": "r", "index": index, "last": last, "data": data })
}

/// The messages of one whole index, in chunks of a few bytes.
fn index(name: &str, commit: Option<&str>, bytes: &[u8]) -> Vec<Value> {
    let mut messages = vec![announced(name, commit, "data")];
    let chunks: Vec<&[u8]> = bytes.chunks(50).collect();
    for (at, part) in chunks.iter().enumerate() {
        messages.push(chunk(at, at + 1 == chunks.len(), &base64(part)));
    }
    if chunks.is_empty() {
        messages.push(chunk(0, true, ""));
    }
    messages
}

fn file(side: &str, path: &str, text: &str) -> Vec<Value> {
    // Each side has IDs of its own here, so a link on the wrong side names no file.
    let id = format!("{side}:{path}");
    let blob = format!("{:0>40x}", text.len() * 7 + path.len());
    vec![
        json!({ "type": "file", "requestId": "r", "fileId": id, "side": side, "path": path, "blob": blob, "content": "text" }),
        json!({ "type": "source", "requestId": "r", "fileId": id, "side": side, "index": 0, "last": true, "data": text }),
    ]
}

fn on_both_sides() -> Vec<Value> {
    ["new", "old"]
        .into_iter()
        .flat_map(|side| [file(side, "a.x", A), file(side, "b.x", B)].concat())
        .collect()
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

/// Answers a request with these messages between its first and its last one.
fn serve_with(limits: Limits, parts: &[Value]) -> Result<Vec<Value>, String> {
    let files = parts.iter().filter(|it| it["type"] == "file").count();
    let opening = json!({ "type": "analyze", "requestId": "r", "protocolVersion": 1, "base": BASE, "head": HEAD });
    let closing = json!({ "type": "end", "requestId": "r", "files": files });
    let input: String = std::iter::once(&opening)
        .chain(parts)
        .chain([&closing])
        .map(|message| format!("{message}\n"))
        .collect();
    let written = Written::default();
    let registry = Registry::new(vec![Box::new(Made("made"))]).unwrap();
    serve(Cursor::new(input), written.clone(), registry, limits)
        .map_err(|failure| failure.to_string())?;
    let bytes = written.0.lock().unwrap().clone();
    Ok(String::from_utf8(bytes)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect())
}

fn answer(indexes: &[Vec<Value>], files: Vec<Value>) -> Vec<Value> {
    serve_with(Limits::default(), &[indexes.concat(), files].concat()).unwrap()
}

/// Each link of an index as `source > target kind spans`.
fn links(messages: &[Value]) -> Vec<String> {
    let facts = messages
        .iter()
        .filter(|it| it["type"] == "facts" && it["producer"]["id"] == "scip");
    facts
        .flat_map(|it| it["edges"].as_array().unwrap())
        .map(|it| {
            let spans = it["spans"].as_array().unwrap().iter();
            let spans: Vec<_> = spans
                .map(|span| format!("{}-{}", span["start"], span["end"]))
                .collect();
            let edge = &it["edge"];
            assert_eq!(edge["status"], "resolved");
            assert_eq!(edge["producer"]["id"], "scip");
            format!(
                "{} > {} {} {}",
                edge["sourceFileId"].as_str().unwrap(),
                edge["target"]["fileId"].as_str().unwrap(),
                edge["kind"].as_str().unwrap(),
                spans.join(",")
            )
        })
        .collect()
}

/// The files that an index read.
fn read(messages: &[Value]) -> Vec<&str> {
    messages
        .iter()
        .filter(|it| it["type"] == "facts" && it["producer"]["id"] == "scip")
        .map(|it| it["fileId"].as_str().unwrap())
        .collect()
}

fn warnings(messages: &[Value]) -> Vec<&str> {
    messages
        .iter()
        .filter(|it| it["type"] == "diagnostic")
        .map(|it| {
            assert_eq!(it["severity"], "warning");
            assert_eq!(it["producer"]["id"], "scip");
            assert!(it.get("file").is_none());
            it["message"].as_str().unwrap()
        })
        .collect()
}

fn analyzers(messages: &[Value]) -> Vec<(&str, &str)> {
    let last = messages.last().unwrap();
    assert_eq!(last["type"], "complete");
    last["analyzers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|it| (it["id"].as_str().unwrap(), it["version"].as_str().unwrap()))
        .collect()
}

/// Expects one warning, and every other message as it is without the index.
fn expect_refused(messages: &[Value], files: &[Value], warning: &str) {
    assert_eq!(warnings(messages), [warning]);
    let others: Vec<_> = messages
        .iter()
        .filter(|it| it["type"] != "diagnostic")
        .cloned()
        .collect();
    assert_eq!(others, answer(&[], files.to_vec()));
}

#[test]
fn an_index_links_only_the_side_it_was_made_from() {
    for (commit, side) in [(BASE, "old"), (HEAD, "new")] {
        let messages = answer(&[index("i.scip", Some(commit), &right())], on_both_sides());
        assert_eq!(
            links(&messages),
            [
                format!("{side}:a.x > {side}:b.x calls 16-19,22-25"),
                format!("{side}:a.x > {side}:b.x imports 7-14"),
            ]
        );
        assert_eq!(
            read(&messages),
            [format!("{side}:a.x"), format!("{side}:b.x")]
        );
        assert_eq!(warnings(&messages), [""; 0]);
    }
}

#[test]
fn several_indexes_each_link_by_themselves() {
    let messages = answer(
        &[
            index("base.scip", Some(BASE), &right()),
            index("stale.scip", Some(OTHER), &right()),
            index("calls.scip", Some(HEAD), &right()),
            // The same links again are the same edges.
            index("again.scip", Some(HEAD), &right()),
        ],
        on_both_sides(),
    );
    assert_eq!(links(&messages).len(), 4);
    assert_eq!(warnings(&messages).len(), 1);
}

#[test]
fn the_version_of_the_producer_follows_the_indexes_and_their_sides() {
    let version = |indexes: &[Vec<Value>]| {
        let messages = answer(indexes, on_both_sides());
        let analyzers = analyzers(&messages);
        let (id, version) = analyzers[analyzers.len() - 1];
        assert_eq!(id, "scip");
        assert!(version.starts_with(analyzers[0].1));
        version.to_owned()
    };
    let (base, head) = (
        index("i.scip", Some(BASE), &right()),
        index("i.scip", Some(HEAD), &right()),
    );
    let other = index("i.scip", Some(HEAD), &[right(), bytes(1, "")].concat());
    let both = version(&[base.clone(), head.clone()]);
    assert_eq!(both, version(&[head.clone(), base.clone()]));
    let mut versions = vec![both, version(&[base]), version(&[head]), version(&[other])];
    versions.sort();
    versions.dedup();
    assert_eq!(versions.len(), 4);
}

#[test]
fn c5_an_index_that_nothing_shows_to_match_is_ignored() {
    let files = on_both_sides();
    let given = |commit, bytes: &[u8]| answer(&[index("i.scip", commit, bytes)], files.clone());
    expect_refused(
        &given(None, &right()),
        &files,
        "The index i.scip has no commit ID saved beside it, so nothing shows that it matches. It isn't used.",
    );
    let unchecked = "The index i.scip names no file that could be checked, so it isn't used. Run the indexer at the top of the repository.";
    for bytes in [definer("elsewhere/b.x"), Vec::new()] {
        expect_refused(&given(Some(HEAD), &bytes), &files, unchecked);
    }

    let mut unsent = files;
    for message in &mut unsent {
        if message["type"] == "file" && message["side"] == "new" {
            message["content"] = json!("truncated");
        }
    }
    unsent.retain(|it| it["type"] == "file" || it["side"] == "old");
    let messages = answer(&[index("i.scip", Some(HEAD), &right())], unsent.clone());
    expect_refused(&messages, &unsent, unchecked);
}

#[test]
fn an_index_of_another_commit_or_text_says_which() {
    let files = on_both_sides();
    let messages = answer(&[index("i.scip", Some(OTHER), &right())], files.clone());
    expect_refused(
        &messages,
        &files,
        "The index i.scip doesn't match this review, so it isn't used. It was made from ccccccc, and the review compares aaaaaaa with bbbbbbb.",
    );
    let moved = [
        file("new", "b.x", "reap sow\n"),
        file("new", "a.x", "sow()\n"),
    ]
    .concat();
    let messages = answer(&[index("i.scip", Some(HEAD), &right())], moved.clone());
    expect_refused(
        &messages,
        &moved,
        "The index i.scip doesn't match the files of bbbbbbb, so it isn't used. The first that differs is b.x.",
    );
}

#[test]
fn c7_a_bad_index_costs_only_itself() {
    let files = on_both_sides();
    let unread = "The index i.scip can't be read as SCIP, so it isn't used.";
    let differs = "The index i.scip doesn't match the files of bbbbbbb, so it isn't used. The first that differs is a.x.";
    let whole = right();
    let outside = [
        document("a.x", UTF8, &[occurrence(&[9, 0, 3], USES, SOW)]),
        definer("b.x"),
    ]
    .concat();
    for (bytes, warning) in [
        (&whole[..whole.len() - 1], unread),
        (b"This is no index.", unread),
        (&outside, differs),
    ] {
        let messages = answer(&[index("i.scip", Some(HEAD), bytes)], files.clone());
        expect_refused(&messages, &files, warning);
    }

    let large =
        "The index i.scip is too large, so it isn't used. All indexes together can take 128 MiB.";
    let messages = answer(
        &[vec![announced("i.scip", Some(HEAD), "truncated")]],
        files.clone(),
    );
    expect_refused(&messages, &files, large);
}

#[test]
fn c7_the_limit_holds_for_all_the_indexes_together() {
    let bytes = right();
    let limits = Limits {
        indexes: bytes.len() * 2 - 1,
        ..Limits::default()
    };
    let small = definer("b.x");
    let parts = [
        index("first.scip", Some(HEAD), &bytes),
        index("second.scip", Some(BASE), &bytes),
        // One that is left out takes no room from the next.
        index("third.scip", Some(BASE), &small),
        on_both_sides(),
    ];
    let messages = serve_with(limits, &parts.concat()).unwrap();
    assert_eq!(links(&messages).len(), 2);
    assert_eq!(
        read(&messages),
        ["new:a.x", "new:b.x", "old:b.x"],
        "the third index is read"
    );
    let warnings = warnings(&messages);
    assert_eq!(warnings.len(), 1);
    assert!(warnings[0].starts_with("The index second.scip is too large"));
}

#[test]
fn the_lines_of_an_index_take_no_room_from_the_files() {
    let files = on_both_sides();
    let size: usize = files.iter().map(|it| it.to_string().len() + 1).sum();
    let limits = Limits {
        request: size + 250,
        ..Limits::default()
    };
    let indexes = vec![index("i.scip", Some(HEAD), &right()); 9].concat();
    let messages = serve_with(limits, &[indexes, files].concat()).unwrap();
    assert_eq!(links(&messages).len(), 2);
}

#[test]
fn c8_a_path_that_is_no_file_of_the_side_links_nothing() {
    for path in ["/b.x", "../b.x", "a/../b.x", "./b.x", "gone.x", ""] {
        let bytes = [document("a.x", UTF8, &uses_of_b()), definer(path)].concat();
        let messages = answer(&[index("i.scip", Some(HEAD), &bytes)], on_both_sides());
        assert_eq!(links(&messages), [""; 0], "{path}");
        assert_eq!(warnings(&messages), [""; 0], "{path}");
        assert_eq!(read(&messages), ["new:a.x"], "{path}");
    }
}

#[test]
fn a_symbol_in_several_files_or_in_its_own_links_nothing() {
    let several = [right(), definer("c.x")].concat();
    let own = [
        document("a.x", UTF8, &uses_of_b()),
        document("a.x", UTF8, &[occurrence(&[1, 0, 3], DEFINES, SOW)]),
    ]
    .concat();
    for bytes in [several, own] {
        let messages = answer(&[index("i.scip", Some(HEAD), &bytes)], on_both_sides());
        assert_eq!(links(&messages), [""; 0]);
    }
}

/// The links of `a.x` on the head, where it has this text and its document these occurrences.
fn links_of(text: &str, occurrences: &[Vec<u8>]) -> Vec<String> {
    let c = [
        occurrence(&[0, 0, 0], DEFINES, "m . . . `c.x`/"),
        occurrence(&[0, 0, 3], DEFINES, "m . . . `c.x`/sow()."),
    ];
    let bytes = [
        document("a.x", UTF8, occurrences),
        definer("b.x"),
        document("c.x", UTF8, &c),
    ]
    .concat();
    let files = [("a.x", text), ("b.x", B), ("c.x", B)].map(|(path, text)| file("new", path, text));
    let messages = answer(&[index("i.scip", Some(HEAD), &bytes)], files.concat());
    assert_eq!(warnings(&messages), [""; 0]);
    links(&messages)
}

#[test]
fn an_import_leads_to_the_file_it_names_and_not_to_where_a_name_is_declared() {
    let declared = occurrence(&[0, 0, 3], USES, "m . . . `c.x`/sow().");
    let named = occurrence(&[0, 4, 11], USES, FILE_B);
    let found = links_of("sow+\"./b.x\";\n", &[declared, named]);
    assert_eq!(found, ["new:a.x > new:b.x imports 0-11"]);
}

#[test]
fn a_reference_that_leads_to_two_files_links_nothing() {
    let both = ["m . . . `c.x`/sow().", SOW].map(|it| occurrence(&[0, 0, 3], USES, it));
    assert_eq!(links_of("sow()\n", &both), [""; 0]);
    assert_eq!(
        links_of("sow()\n", &both[..1]),
        ["new:a.x > new:c.x calls 0-3"]
    );
}

#[test]
fn c11_an_adapters_guess_at_the_same_file_leaves_no_room_for_a_link() {
    let found = links_of("\"./b.x\"?;\n", &[occurrence(&[0, 0, 7], USES, FILE_B)]);
    assert_eq!(found, [""; 0]);
    let other = occurrence(&[0, 0, 7], USES, "m . . . `c.x`/");
    let found = links_of("\"./b.x\"?;\n", &[other]);
    assert_eq!(found, ["new:a.x > new:c.x imports 0-8"]);
}

#[test]
fn a_file_with_a_link_too_long_for_a_line_counts_as_not_read() {
    const CALLS: i32 = 40_000;
    let calls: Vec<_> = (0..CALLS)
        .map(|line| occurrence(&[line, 0, 3], USES, SOW))
        .collect();
    let bytes = [document("a.x", UTF8, &calls), definer("b.x")].concat();
    let text = "sow()\n".repeat(calls.len());
    let parts = [
        index("i.scip", Some(HEAD), &bytes),
        file("new", "a.x", &text),
        file("new", "b.x", B),
    ];
    let limits = Limits {
        chunk: text.len(),
        ..Limits::default()
    };
    let messages = serve_with(limits, &parts.concat()).unwrap();
    assert_eq!(read(&messages), ["new:b.x"]);
}

#[test]
fn a_file_with_a_reference_that_cannot_be_counted_is_not_read() {
    let text = "é sow()\nsow()\n";
    let bytes = [
        document("a.x", UNSET, &[occurrence(&[1, 0, 3], USES, SOW)]),
        definer("b.x"),
    ]
    .concat();
    let files = [file("new", "a.x", text), file("new", "b.x", B)].concat();
    let messages = answer(&[index("i.scip", Some(HEAD), &bytes)], files);
    assert_eq!(read(&messages), ["new:b.x"]);
    assert_eq!(links(&messages), [""; 0]);
}

#[test]
fn an_index_out_of_its_place_ends_the_request() {
    let (data, files) = (announced("i.scip", None, "data"), on_both_sides());
    let limits = Limits {
        chunk: 40,
        ..Limits::default()
    };
    for (parts, problem) in [
        (
            [files[..2].to_vec(), index("i.scip", None, b"")].concat(),
            "out of order",
        ),
        (vec![chunk(0, true, "")], "out of order"),
        (vec![data.clone()], "chunk 0 of the index \"i.scip\""),
        (vec![data.clone(), chunk(1, true, "")], "chunk 0"),
        (
            vec![data.clone(), chunk(0, false, ""), chunk(0, true, "")],
            "chunk 1",
        ),
        (
            vec![data.clone(), chunk(0, true, "no!")],
            "isn't valid base64",
        ),
        (
            vec![data, chunk(0, true, &"AAAA".repeat(14))],
            "over the chunk limit of 40 bytes",
        ),
    ] {
        let failure = serve_with(limits, &parts).unwrap_err();
        assert!(failure.contains(problem), "{failure}");
    }
}

#[test]
fn no_adapter_takes_the_id_of_the_indexes() {
    let taken = Registry::new(vec![Box::new(Made("scip"))]).err();
    let id = Id::try_from("scip").unwrap();
    assert_eq!(taken, Some(RegistryError::DuplicateId(id)));
}
