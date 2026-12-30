//! An adapter written outside the crate, with nothing but its public items.

use mergemap_language_core::{
    AdapterError, ByteSpan, Capability, CapabilityName, CapabilityReport, DependencyEdgeKind,
    Descriptor, Extraction, FileFacts, FileKind, Id, LanguageAnalyzer, ProjectFile, ProjectIndex,
    Reference, ReferenceKind, Resolution, ResolvedEdge, ResolvedTarget, Side, SourceFile, Text,
};

/// Reads a file as the name of one other file.
struct Links;

impl LanguageAnalyzer for Links {
    fn descriptor(&self) -> Descriptor {
        Descriptor {
            id: Id::try_from("links").unwrap(),
            version: Text::try_from("1").unwrap(),
            kinds: vec![FileKind {
                id: "link".to_owned(),
                extensions: vec!["link".to_owned()],
                filenames: vec![],
            }],
            capabilities: vec![CapabilityName::Semantics],
        }
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        let name = Text::try_from(file.text).map_err(|_| AdapterError {
            message: "The file is empty.".to_owned(),
        })?;
        let span = ByteSpan {
            start: 0,
            end: u32::try_from(file.text.len()).unwrap(),
        };
        Ok(Extraction {
            facts: FileFacts {
                references: vec![Reference {
                    name,
                    kind: ReferenceKind::Import,
                    span,
                }],
                ..FileFacts::default()
            },
            coverage: vec![CapabilityReport {
                capability: CapabilityName::Semantics,
                status: Capability::Available,
            }],
            ..Extraction::default()
        })
    }

    fn resolve(&self, project: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        let edges = project.files.iter().flat_map(|file| {
            let references = file.facts.map_or(&[][..], |facts| &facts.references);
            references.iter().enumerate().map(|(reference, to)| {
                let target = project.files.iter().find(|other| other.path == *to.name);
                ResolvedEdge {
                    source: file.id.clone(),
                    reference,
                    kind: DependencyEdgeKind::Imports,
                    target: target.map_or(ResolvedTarget::Unresolved, |found| {
                        ResolvedTarget::File(found.id.clone())
                    }),
                }
            })
        });
        Ok(Resolution {
            edges: edges.collect(),
            ..Resolution::default()
        })
    }
}

#[test]
fn an_adapter_outside_the_crate_extracts_and_resolves() {
    let adapter: Box<dyn LanguageAnalyzer> = Box::new(Links);
    let extraction = adapter
        .extract(&SourceFile {
            kind: "link",
            text: "b.link",
        })
        .unwrap();
    let ids = ["a", "b"].map(|id| Id::try_from(id).unwrap());
    let files = [
        ProjectFile {
            id: &ids[0],
            path: "a.link",
            facts: Some(&extraction.facts),
        },
        ProjectFile {
            id: &ids[1],
            path: "b.link",
            facts: None,
        },
    ];
    let resolution = adapter
        .resolve(&ProjectIndex {
            side: Side::New,
            files: &files,
        })
        .unwrap();
    assert_eq!(resolution.edges.len(), 1);
    assert!(
        matches!(&resolution.edges[0].target, ResolvedTarget::File(id) if *id == ids[1]),
        "{:?}",
        resolution.edges
    );
}

#[test]
fn an_adapter_error_says_what_its_message_says() {
    let error = Links
        .extract(&SourceFile {
            kind: "link",
            text: "",
        })
        .unwrap_err();
    assert_eq!(error.to_string(), "The file is empty.");
}

fn slice(text: &str, start: u32, end: u32) -> Option<&str> {
    SourceFile { kind: "text", text }.slice(&ByteSpan { start, end })
}

#[test]
fn slices_the_exact_bytes_of_the_original_text() {
    // `é` is two bytes, `🦀` is four and each line ends in two.
    let text = "é = 1\r\n🦀 = 2\r\n";
    assert_eq!(slice(text, 0, 2), Some("é"));
    assert_eq!(slice(text, 6, 8), Some("\r\n"));
    assert_eq!(slice(text, 8, 12), Some("🦀"));
    assert_eq!(slice(text, 0, 18), Some(text));
    assert_eq!(slice(text, 18, 18), Some(""));
}

#[test]
fn slices_nothing_for_a_span_that_is_no_part_of_the_text() {
    let text = "é = 1\r\n";
    assert_eq!(slice(text, 0, 9), None, "past the end");
    assert_eq!(slice(text, 9, 9), None, "outside");
    assert_eq!(slice(text, u32::MAX, u32::MAX), None, "far outside");
    assert_eq!(slice(text, 4, 3), None, "reversed");
    assert_eq!(slice(text, 1, 3), None, "from inside a character");
    assert_eq!(slice(text, 0, 1), None, "to inside a character");
}
