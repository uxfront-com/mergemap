//! The same executable with two adapters for a made-up language, for the tests in `tests/`.
//!
//! Each line of a `.toy` file is a word and what it applies to:
//!
//! - `def a` declares `a`.
//! - `use b` refers to the file `b.toy`, and `maybe b` guesses at it.
//! - `stuck` makes linking fail for the whole side.
//! - `note a` leaves a diagnostic.
//! - `spin` never returns, and `crash` panics with the whole file as its message.
//! - `break` panics too, and writes nothing to standard error itself.

use std::{process::ExitCode, thread, time::Duration};

use mergemap_language_core::{
    AdapterError, AnalyzerMessageSeverity, ByteSpan, Capability, CapabilityName, CapabilityReport,
    Declaration, DeclarationKind, DependencyEdgeKind, Descriptor, Diagnostic, Extraction, FileKind,
    Id, LanguageAnalyzer, ProjectIndex, Reference, ReferenceKind, Resolution, ResolvedEdge,
    ResolvedTarget, SourceFile, Text,
};

fn text(value: &str) -> Text {
    Text::try_from(value).unwrap()
}

fn descriptor(id: &str, capabilities: Vec<CapabilityName>) -> Descriptor {
    Descriptor {
        id: Id::try_from(id).unwrap(),
        version: text("1.0.0"),
        kinds: vec![FileKind {
            id: "toy".to_owned(),
            extensions: vec!["toy".to_owned()],
            filenames: vec![],
        }],
        capabilities,
    }
}

struct Toy;

/// Marks a file with the word `stuck`, for `resolve`.
const STUCK: char = '!';

impl LanguageAnalyzer for Toy {
    fn descriptor(&self) -> Descriptor {
        let capabilities = vec![CapabilityName::Syntax, CapabilityName::Semantics];
        descriptor("toy", capabilities)
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        let mut found = Extraction::default();
        let mut start = 0;
        for line in file.text.split_inclusive('\n') {
            let content = line.trim_end();
            let span = ByteSpan {
                start,
                end: start + u32::try_from(content.len()).unwrap(),
            };
            start += u32::try_from(line.len()).unwrap();
            let (word, name) = content.split_once(' ').unwrap_or((content, ""));
            match word {
                "def" => found.facts.declarations.push(Declaration {
                    name: text(name),
                    kind: DeclarationKind::Value,
                    span,
                }),
                "use" | "maybe" => {
                    found.facts.references.push(Reference {
                        name: text(name),
                        kind: ReferenceKind::Import,
                        span,
                    });
                    // Which references are guesses, for `resolve`.
                    found
                        .facts
                        .private
                        .push(if word == "use" { 'u' } else { 'm' });
                }
                "stuck" => found.facts.private.push(STUCK),
                "note" => found.diagnostics.push(Diagnostic {
                    severity: AnalyzerMessageSeverity::Info,
                    message: text(name),
                    span: Some(span),
                }),
                "spin" => loop {
                    thread::sleep(Duration::from_millis(1));
                },
                "crash" => {
                    eprintln!("toy: about to crash");
                    panic!("{}", file.text);
                }
                "break" => panic!("{}", file.text),
                _ => {}
            }
        }
        let capabilities = [CapabilityName::Syntax, CapabilityName::Semantics];
        found.coverage = Vec::from(capabilities.map(|capability| CapabilityReport {
            capability,
            status: Capability::Available,
        }));
        Ok(found)
    }

    fn resolve(&self, project: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        let mut resolution = Resolution::default();
        for file in project.files {
            let Some(facts) = file.facts else { continue };
            if facts.private.contains(STUCK) {
                return Err(AdapterError {
                    message: "It's stuck.".to_owned(),
                });
            }
            for (position, (reference, how)) in facts
                .references
                .iter()
                .zip(facts.private.chars())
                .enumerate()
            {
                let path = format!("{}.toy", *reference.name);
                let target = project.files.iter().find(|other| other.path == path);
                resolution.edges.push(ResolvedEdge {
                    source: file.id.clone(),
                    reference: position,
                    kind: DependencyEdgeKind::Imports,
                    target: match (target.map(|found| found.id.clone()), how) {
                        (Some(id), 'u') => ResolvedTarget::File(id),
                        (Some(id), _) => ResolvedTarget::Candidate(id),
                        (None, _) => ResolvedTarget::Unresolved,
                    },
                });
            }
        }
        Ok(resolution)
    }
}

/// Counts a file's lines, so two adapters read each one.
struct Counter;

impl LanguageAnalyzer for Counter {
    fn descriptor(&self) -> Descriptor {
        descriptor("counter", vec![CapabilityName::Framework])
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        Ok(Extraction {
            coverage: vec![CapabilityReport {
                capability: CapabilityName::Framework,
                status: Capability::Partial(text(&format!("{} lines.", file.text.lines().count()))),
            }],
            ..Extraction::default()
        })
    }

    fn resolve(&self, _: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        Ok(Resolution::default())
    }
}

fn main() -> ExitCode {
    mergemap_cli::run(vec![Box::new(Toy), Box::new(Counter)])
}
