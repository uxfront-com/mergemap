//! Indexes written by hand, and one from each of two real indexers.

mod encode;

use encode::{DEFINES, UNSET, USES, UTF8, bytes, document, occurrence};
use mergemap_parser_scip::{Index, Mismatch, NotScip, Target, Uses};

/// The other values of `PositionEncoding`.
const UTF16: u8 = 2;
const UTF32: u8 = 3;

/// A project that each real indexer read, as its files were.
const TYPESCRIPT: &[u8] = include_bytes!("data/typescript.scip");
const TYPESCRIPT_A: &str = "import { sow } from \"./b\";\n\nconst mark = \"é🚀\"; sow(mark);\nexport const grown = [mark].map((it) => sow(it));\n";
const TYPESCRIPT_B: &str = "export const sow = (bed: string) => bed;\n";
const PYTHON: &[u8] = include_bytes!("data/python.scip");
const PYTHON_APP: &str = "from garden.beds import sow\n\ns = \"é🚀\"; sow(s)\nprint(sow(1))\n";
const PYTHON_BEDS: &str = "def sow(bed):\n    return bed\n";

/// An index where `b.x` defines `sow` and itself, and `a.x` has these occurrences.
fn index(encoding: u8, occurrences: &[Vec<u8>]) -> Index {
    let b = [
        occurrence(&[0, 0, 0], DEFINES, "x . . . `b.x`/"),
        occurrence(&[0, 0, 3], DEFINES, "x . . . `b.x`/sow()."),
    ];
    let documents = [
        document("b.x", UTF8, &b),
        document("a.x", encoding, occurrences),
    ];
    Index::read(documents.concat()).unwrap()
}

fn uses(index: &Index, path: &str, text: &str) -> Result<Uses, Mismatch> {
    let mut found = index.uses_in(path, text)?;
    let uses = found.pop().expect("the index has the document");
    assert!(found.is_empty());
    Ok(uses)
}

const SOW: &str = "x . . . `b.x`/sow().";

/// The one use of a line that calls `sow` after characters of several bytes.
fn place_of(encoding: u8, column: i32, text: &str) -> Result<Vec<(u32, u32)>, Mismatch> {
    let index = index(encoding, &[occurrence(&[1, column, column + 3], USES, SOW)]);
    let uses = uses(&index, "a.x", text)?;
    let everything = 0..u32::try_from(text.len()).unwrap();
    Ok(uses
        .within(&everything)
        .map(|it| (it.span.start, it.span.end))
        .collect())
}

const WIDE: &str = "é\n\"é🚀\" sow\n\"é🚀\" sow";

#[test]
fn c9_utf_8_columns_are_bytes() {
    assert_eq!(place_of(UTF8, 9, WIDE), Ok(vec![(12, 15)]));
    assert_eq!(&WIDE[12..15], "sow");
}

#[test]
fn c9_utf_16_columns_are_units() {
    assert_eq!(place_of(UTF16, 6, WIDE), Ok(vec![(12, 15)]));
}

#[test]
fn c9_utf_32_columns_are_characters() {
    assert_eq!(place_of(UTF32, 5, WIDE), Ok(vec![(12, 15)]));
}

#[test]
fn c9_an_unset_encoding_counts_only_lines_that_are_ascii_so_far() {
    let text = "\nsow 1 é sow";
    assert_eq!(place_of(UNSET, 0, text), Ok(vec![(1, 4)]));
    // After the `é`, no column can be told, and none is called wrong.
    for column in [8, 9, 10, 99] {
        assert_eq!(place_of(UNSET, column, text), Ok(vec![]));
    }
    let index = index(UNSET, &[]);
    let found = uses(&index, "a.x", text).unwrap();
    assert!(found.counts(&(1..4)));
    assert!(!found.counts(&(10..13)));
    assert!(!found.counts(&(1..13)), "a span that reaches over the `é`");
}

#[test]
fn a_line_counts_by_itself_in_each_encoding() {
    for (encoding, column) in [(UTF8, 9), (UTF16, 6), (UTF32, 5)] {
        let index = index(encoding, &[occurrence(&[2, column, column + 3], USES, SOW)]);
        let uses = uses(&index, "a.x", WIDE).unwrap();
        assert_eq!(uses.at(&(25..28)).count(), 1, "{encoding}");
        assert_eq!(&WIDE[25..28], "sow");
    }
}

#[test]
fn a_position_inside_a_character_or_past_its_line_is_outside() {
    let text = "\n🚀é";
    for (encoding, [start, end]) in [
        (UTF8, [1, 4]),
        (UTF16, [1, 2]),
        (UTF8, [4, 7]),
        (UTF16, [0, 4]),
        (UTF32, [0, 3]),
        (UTF32, [1, 0]),
        (UTF32, [-1, 1]),
        (UNSET, [-1, 0]),
    ] {
        let index = index(encoding, &[occurrence(&[1, start, end], USES, SOW)]);
        assert_eq!(
            uses(&index, "a.x", text).err(),
            Some(Mismatch),
            "{encoding} {start} {end}"
        );
    }
    for line in [2, i32::MAX, -1] {
        let index = index(UTF8, &[occurrence(&[line, 0, 0], USES, SOW)]);
        assert_eq!(uses(&index, "a.x", text).err(), Some(Mismatch), "{line}");
    }
}

#[test]
fn the_first_line_after_a_byte_order_mark_counts_in_no_encoding() {
    let text = "\u{feff}sow\nsow";
    for encoding in [UNSET, UTF8, UTF16, UTF32] {
        let index = index(
            encoding,
            &[
                occurrence(&[0, 0, 3], DEFINES, "x . . . other."),
                occurrence(&[0, 0, 3], USES, SOW),
                occurrence(&[1, 0, 3], USES, SOW),
            ],
        );
        let uses = uses(&index, "a.x", text).unwrap();
        assert!(!uses.counts(&(3..6)));
        assert!(uses.counts(&(7..10)));
        assert_eq!(uses.within(&(0..10)).count(), 1);
    }
}

#[test]
fn lines_after_a_break_that_only_some_indexers_see_do_not_count() {
    for line_break in ["\r", "\u{2028}", "\u{2029}"] {
        let text = format!("sow\n//{line_break}sow\nsow");
        // An indexer that splits there says the last call is on line 3.
        let index = index(
            UTF16,
            &[
                occurrence(&[0, 0, 3], USES, SOW),
                occurrence(&[3, 0, 3], USES, SOW),
            ],
        );
        let uses = uses(&index, "a.x", &text).unwrap();
        let end = u32::try_from(text.len()).unwrap();
        assert!(uses.counts(&(0..3)));
        assert!(!uses.counts(&(end - 3..end)));
        assert_eq!(uses.within(&(0..end)).count(), 1);
    }
    // A carriage return before a line feed ends the same line for everyone.
    let index = index(UTF16, &[occurrence(&[1, 0, 3], USES, SOW)]);
    let uses = uses(&index, "a.x", "sow\r\nsow\r\n").unwrap();
    assert_eq!(uses.at(&(5..8)).count(), 1);
}

#[test]
fn a_definition_has_to_cover_the_name_in_its_symbol() {
    let check = |symbol: &str, range: &[i32]| {
        let index = index(UTF8, &[occurrence(range, DEFINES, symbol)]);
        uses(&index, "a.x", "sow reap\n").is_ok()
    };
    let (sow, reap) = ([0, 0, 3], [0, 4, 8]);
    for symbol in [
        "x . . . sow().",
        "x . . . sow(+1).",
        "x . . . `a.x`/sow#",
        "x . . . `a.x`/Bed#sow.",
    ] {
        assert!(check(symbol, &sow), "{symbol}");
        assert!(!check(symbol, &reap), "{symbol}");
    }
    // Names the symbol doesn't say as they are in the text.
    for symbol in [
        "x . . . sow0:",
        "x . . . sow/",
        "x . . . Bed#[sow]",
        "x . . . plant().(sow)",
        "x . . . `<get>sow`().",
        "x . . . `\"sow\"`.",
        "local sow",
        "",
    ] {
        assert!(check(symbol, &reap), "{symbol}");
    }
    assert!(check("x . . . sow.", &[0, 4, 4]), "it covers no text");
    assert!(check("x . . . sow.", &[0, 4, 1, 0]), "it covers two lines");
}

#[test]
fn a_document_with_a_text_of_its_own_has_to_hold_the_same_one() {
    let with_text = [bytes(1, "a.x"), bytes(5, "sow\n")].concat();
    let index = Index::read(bytes(2, with_text)).unwrap();
    assert!(uses(&index, "a.x", "sow\n").is_ok());
    assert_eq!(uses(&index, "a.x", "sow").err(), Some(Mismatch));
}

#[test]
fn a_symbol_leads_to_its_document_or_to_several() {
    let twice = [occurrence(&[0, 0, 3], DEFINES, "x . . . twice.")];
    let users = [
        occurrence(&[0, 0, 3], USES, SOW),
        occurrence(&[0, 4, 7], USES, "x . . . `b.x`/"),
        occurrence(&[0, 8, 11], USES, "x . . . twice."),
        occurrence(&[0, 12, 15], USES, "x . . . nowhere."),
        occurrence(&[0, 16, 19], USES, "local 1"),
    ];
    let b = [
        occurrence(&[0, 0, 0], DEFINES, "x . . . `b.x`/"),
        occurrence(&[0, 0, 3], DEFINES, SOW),
        // A second declaration of the same symbol in the same document is no doubt.
        occurrence(&[1, 0, 3], DEFINES, SOW),
    ];
    let documents = [
        document("c.x", UTF8, &twice),
        document("a.x", UTF8, &users),
        document("b.x", UTF8, &b),
        document("d.x", UTF8, &twice),
    ];
    let index = Index::read(documents.concat()).unwrap();
    let uses = uses(&index, "a.x", "sow bbb two non loc").unwrap();
    let found: Vec<_> = uses
        .within(&(0..19))
        .map(|it| match it.target {
            Target::Document { id, is_file } => (it.span.start, index.path_of(id), is_file),
            Target::Several => (it.span.start, "several", false),
        })
        .collect();
    assert_eq!(
        found,
        [(0, "b.x", false), (4, "b.x", true), (8, "several", false)]
    );
    assert_eq!(uses.within(&(1..10)).count(), 1);
}

#[test]
fn each_form_of_a_range_reads_the_same() {
    let symbol = bytes(2, SOW);
    let unpacked = [vec![1 << 3, 1, 1 << 3, 2, 1 << 3, 5], symbol.clone()].concat();
    let older = [bytes(1, [1, 2, 1, 5]), symbol.clone()].concat();
    let single = bytes(8, [1 << 3, 1, 2 << 3, 2, 3 << 3, 5]);
    let multi = bytes(9, [1 << 3, 1, 2 << 3, 2, 3 << 3, 1, 4 << 3, 5]);
    // The newer form wins over the older one.
    let both = [bytes(1, [0, 0, 1]), single.clone(), symbol.clone()].concat();
    let newer = [single, symbol.clone()].concat();
    let newer_lines = [multi, symbol].concat();
    for fields in [unpacked, older, newer, newer_lines, both] {
        let index = index(UTF8, &[bytes(2, fields)]);
        let uses = uses(&index, "a.x", "\n  sow").unwrap();
        assert_eq!(uses.at(&(3..6)).count(), 1);
    }
}

#[test]
fn bytes_of_another_form_are_refused() {
    let range = |numbers: &[u8]| document("a.x", UTF8, &[bytes(2, bytes(1, numbers))]);
    for (case, given) in [
        ("a sentence", b"hello, this is no index".to_vec()),
        ("an open group", vec![2 << 3 | 3]),
        ("the field 0", vec![0, 0]),
        ("a length past the end", vec![2 << 3 | 2, 5, 0]),
        ("a number with no end", vec![9 << 3, 0xff]),
        (
            "a number of 11 bytes",
            [vec![9 << 3], vec![0x80; 10], vec![0]].concat(),
        ),
        ("a document that is a number", vec![2 << 3, 1]),
        ("a path that isn't UTF-8", bytes(2, bytes(1, [0xff]))),
        ("a text that isn't UTF-8", bytes(2, bytes(5, [0xff]))),
        (
            "a symbol that isn't UTF-8",
            bytes(2, bytes(2, bytes(2, [0xff]))),
        ),
        ("a range of 2 numbers", range(&[0, 0])),
        ("a range of 5 numbers", range(&[0, 0, 0, 0, 0])),
        ("no range", range(&[])),
    ] {
        assert_eq!(Index::read(given).err(), Some(NotScip), "{case}");
    }
}

#[test]
fn fields_that_are_not_read_are_passed_over() {
    let later = [
        vec![15 << 3, 1],
        vec![14 << 3 | 1, 0, 0, 0, 0, 0, 0, 0, 0],
        vec![13 << 3 | 5, 0, 0, 0, 0],
        bytes(12, "later"),
    ]
    .concat();
    let known = document("a.x", 9, &[]);
    let index = Index::read([later.clone(), bytes(1, &later), known].concat()).unwrap();
    assert!(uses(&index, "a.x", "sow").is_ok());
    assert!(Index::read(Vec::new()).is_ok());
}

/// Each use of a real index as the text it covers and the path it leads to.
fn read_real(index: &'static [u8], path: &str, text: &str) -> Vec<(u32, String, String)> {
    let index = Index::read(index.to_vec()).unwrap();
    let uses = uses(&index, path, text).unwrap();
    uses.within(&(0..u32::try_from(text.len()).unwrap()))
        .filter_map(|it| match it.target {
            Target::Document { id, .. } if index.path_of(id) != path => {
                let covered = &text[it.span.start as usize..it.span.end as usize];
                Some((
                    it.span.start,
                    covered.to_owned(),
                    index.path_of(id).to_owned(),
                ))
            }
            _ => None,
        })
        .collect()
}

fn found(at: u32, text: &str, path: &str) -> (u32, String, String) {
    (at, text.to_owned(), path.to_owned())
}

#[test]
fn c9_a_real_index_of_typescript() {
    assert_eq!(
        read_real(TYPESCRIPT, "src/a.ts", TYPESCRIPT_A),
        [
            found(9, "sow", "src/b.ts"),
            found(20, "\"./b\"", "src/b.ts"),
            found(51, "sow", "src/b.ts"),
            found(102, "sow", "src/b.ts"),
        ]
    );
    assert_eq!(read_real(TYPESCRIPT, "src/b.ts", TYPESCRIPT_B), []);
}

#[test]
fn c9_a_real_index_of_python() {
    // It doesn't say what its columns count, so the call after the `é` isn't read.
    assert_eq!(
        read_real(PYTHON, "app.py", PYTHON_APP),
        [
            found(5, "garden.beds", "garden/beds.py"),
            found(24, "sow", "garden/beds.py"),
            found(56, "sow", "garden/beds.py"),
        ]
    );
    let index = Index::read(PYTHON.to_vec()).unwrap();
    assert!(
        !uses(&index, "app.py", PYTHON_APP)
            .unwrap()
            .counts(&(43..46))
    );
    assert_eq!(read_real(PYTHON, "garden/beds.py", PYTHON_BEDS), []);
}

#[test]
fn c7_an_index_cut_or_changed_at_any_byte_never_panics() {
    for (whole, path, text) in [
        (TYPESCRIPT, "src/a.ts", TYPESCRIPT_A),
        (PYTHON, "app.py", PYTHON_APP),
    ] {
        let read = |given: Vec<u8>| {
            let Ok(index) = Index::read(given) else {
                return false;
            };
            for uses in index.uses_in(path, text).unwrap_or_default() {
                for it in uses.within(&(0..u32::MAX)) {
                    assert!(
                        text.get(it.span.start as usize..it.span.end as usize)
                            .is_some()
                    );
                }
            }
            true
        };
        let whole_cuts = (0..whole.len())
            .filter(|end| read(whole[..*end].to_vec()))
            .count();
        // Only a cut between two of the index's own fields leaves a shorter whole index.
        assert!(whole_cuts < 12, "{whole_cuts}");
        for at in 0..whole.len() {
            for bit in 0..8 {
                let mut changed = whole.to_vec();
                changed[at] ^= 1 << bit;
                read(changed);
            }
        }
    }
}

#[test]
fn the_real_indexes_name_no_ones_folder() {
    for index in [TYPESCRIPT, PYTHON] {
        let text = String::from_utf8_lossy(index);
        assert!(text.contains("file:///project"));
        for folder in ["/Users/", "/home/"] {
            assert!(!text.contains(folder));
        }
    }
}

#[test]
fn a_definition_is_held_to_a_plain_name_alone() {
    let defines = |symbol: &str, text: &str| {
        let columns = i32::try_from(text.len()).unwrap();
        let defined = [occurrence(&[0, 0, columns], DEFINES, symbol)];
        let index = Index::read(document("a.x", UTF8, &defined)).unwrap();
        uses(&index, "a.x", text).is_ok()
    };
    for held in [
        "p/bed#",
        "p/bed.",
        "p/bed().",
        "p/bed(+1).",
        "p/Plot#bed.",
        "p . . . bed.",
    ] {
        assert!(defines(held, "bed"), "{held}");
        assert!(!defines(held, "row"), "{held}");
    }
    // The part of a name that is plain isn't the name.
    for free in ["p/bed0:", "p/`a b`#", "p/é_bed.", "p/[T]", "p/().(it)"] {
        assert!(defines(free, "row"), "{free}");
    }
}

#[test]
fn a_local_symbol_leads_nowhere() {
    let occurrences = [
        occurrence(&[0, 0, 3], DEFINES, "local 1"),
        occurrence(&[0, 4, 7], USES, "local 1"),
    ];
    let index = index(UTF8, &occurrences);
    let uses = uses(&index, "a.x", "sow sow").unwrap();
    assert_eq!(uses.within(&(0..7)).count(), 0);
}

#[test]
fn documents_of_one_file_are_read_together_for_each_encoding() {
    let at = |column: i32| [occurrence(&[0, column, column + 3], USES, SOW)];
    let documents = [
        document("a.x", UTF8, &at(7)),
        document("a.x", UTF16, &at(4)),
        document("a.x", UTF8, &at(3)),
        document("b.x", UTF8, &[occurrence(&[0, 0, 3], DEFINES, SOW)]),
    ];
    let index = Index::read(documents.concat()).unwrap();
    let starts = |uses: &Uses| -> Vec<u32> {
        let all = uses.within(&(0..u32::MAX));
        all.map(|it| it.span.start).collect()
    };
    let found = index.uses_in("a.x", "\u{e9} sow sow").unwrap();
    assert_eq!(
        found.iter().map(starts).collect::<Vec<_>>(),
        [vec![3, 7], vec![5]]
    );
}

#[test]
fn c7_a_file_listed_many_times_has_its_text_read_once() {
    // Read again for each document, this text would take hours.
    let listed = document("a.x", UTF8, &[]).repeat(1_000_000);
    let text = "\u{e9}\n".repeat(1_000_000);
    let index = Index::read(listed).unwrap();
    assert_eq!(index.uses_in("a.x", &text).unwrap().len(), 1);
}
