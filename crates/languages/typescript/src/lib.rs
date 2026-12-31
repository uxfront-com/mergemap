//! The adapter for TypeScript, JavaScript and Vue files: what each one declares, imports and calls.

mod facts;
mod grammar;
mod vue;

use facts::{Findings, to_span};
use grammar::Grammar;
use mergemap_language_core::{
    AdapterError, AnalyzerMessageSeverity, Capability, CapabilityName, CapabilityReport,
    Descriptor, Diagnostic, Extraction, FileFacts, FileKind, Id, LanguageAnalyzer, ProjectIndex,
    ReferenceKind, Resolution, SourceFile, Text,
};
use mergemap_parser_tree_sitter::{Limits, ParseError, Source};

const ID: &str = "typescript";

// The kinds of file. A script block of a Vue file says one of the first three, or `jsx`.
const TS: &str = "ts";
const TSX: &str = "tsx";
const JS: &str = "js";
const VUE: &str = "vue";

const NOT_LINKED: &str = "This file's references aren't linked to other files yet.";
const PARTLY_READ: &str = "The parser couldn't read part of this file.";
const NOT_READ: &str = "The parser couldn't read it.";
const OTHER_LANGUAGE: &str = "It has a script in a language this adapter doesn't read.";

pub struct TypeScript {
    ts: Grammar,
    tsx: Grammar,
    js: Grammar,
}

impl Default for TypeScript {
    fn default() -> Self {
        Self {
            ts: Grammar::typescript(),
            tsx: Grammar::tsx(),
            js: Grammar::javascript(),
        }
    }
}

impl LanguageAnalyzer for TypeScript {
    fn descriptor(&self) -> Descriptor {
        let kind = |id: &str, extensions: &[&str]| FileKind {
            id: id.to_owned(),
            extensions: extensions.iter().map(ToString::to_string).collect(),
            filenames: vec![],
        };
        Descriptor {
            id: Id::try_from(ID).expect("the ID isn't empty"),
            version: text(env!("ADAPTER_VERSION")),
            kinds: vec![
                kind(TS, &["ts", "mts", "cts"]),
                kind(TSX, &["tsx"]),
                kind(JS, &["js", "mjs", "cjs", "jsx"]),
                kind(VUE, &["vue"]),
            ],
            capabilities: vec![CapabilityName::Syntax, CapabilityName::Semantics],
        }
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        let source = Source::new(file.text, Limits::default()).map_err(unparsed)?;
        let mut found = Findings::default();
        let is_whole = if let Some(grammar) = self.grammar(file.kind) {
            let tree = source.parse(&grammar.language).map_err(unparsed)?;
            found.read(grammar, file.text, &tree);
            true
        } else {
            self.read_component(file.text, &source, &mut found)?
        };
        found.sort();

        let has_facts = !found.declarations.is_empty() || !found.references.is_empty();
        let mut gaps = Vec::new();
        if !is_whole {
            gaps.push(OTHER_LANGUAGE);
        }
        let mut diagnostics = Vec::new();
        if let Some(first) = found.unread.first() {
            if !has_facts {
                return Err(failure(NOT_READ));
            }
            gaps.push(PARTLY_READ);
            let message = match found.unread.len() {
                1 => "The parser couldn't read this part of the file.".to_owned(),
                count => {
                    format!(
                        "The parser couldn't read {count} parts of this file. This is the first."
                    )
                }
            };
            diagnostics.push(Diagnostic {
                severity: AnalyzerMessageSeverity::Warning,
                message: text(&message),
                span: Some(*first),
            });
        }
        let syntax = if gaps.is_empty() {
            Capability::Available
        } else {
            Capability::Partial(text(&gaps.join(" ")))
        };
        Ok(Extraction {
            facts: FileFacts {
                declarations: found.declarations,
                references: found.references,
                private: String::new(),
            },
            diagnostics,
            coverage: vec![
                CapabilityReport {
                    capability: CapabilityName::Syntax,
                    status: syntax,
                },
                CapabilityReport {
                    capability: CapabilityName::Semantics,
                    status: Capability::Unavailable(text(NOT_LINKED)),
                },
            ],
        })
    }

    /// Links nothing yet, and `extract` says so for each file.
    fn resolve(&self, _: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        Ok(Resolution::default())
    }
}

impl TypeScript {
    fn grammar(&self, lang: &str) -> Option<&Grammar> {
        match lang {
            TS => Some(&self.ts),
            TSX => Some(&self.tsx),
            JS | "jsx" => Some(&self.js),
            _ => None,
        }
    }

    /// Reads the scripts of a Vue file. Returns whether it could read the language of each.
    fn read_component(
        &self,
        text: &str,
        source: &Source<'_>,
        found: &mut Findings,
    ) -> Result<bool, AdapterError> {
        let component = vue::component(text);
        found.unread.extend(component.unclosed.map(to_span));
        let mut others = 0;
        for script in &component.scripts {
            if let Some(src) = script.src {
                // Vue reads the file in place of the block's own text.
                found.refer(ReferenceKind::Import, src, to_span(script.tag.clone()));
            } else if let Some(grammar) = self.grammar(script.lang.unwrap_or(JS)) {
                let part = script.content.clone();
                let tree = source
                    .parse_part(&grammar.language, part)
                    .map_err(unparsed)?;
                found.read(grammar, text, &tree);
            } else {
                others += 1;
            }
        }
        if others > 0 && others == component.scripts.len() {
            return Err(failure(OTHER_LANGUAGE));
        }
        Ok(others == 0)
    }
}

fn unparsed(error: ParseError) -> AdapterError {
    failure(&error.to_string())
}

fn failure(message: &str) -> AdapterError {
    AdapterError {
        message: message.to_owned(),
    }
}

fn text(sentence: &str) -> Text {
    Text::try_from(sentence).expect("a sentence isn't empty")
}
