//! The adapter for Python files: what each one declares, imports and calls, and which file each
//! import leads to.

mod config;
mod facts;
mod grammar;
mod paths;
mod resolve;
mod standard;

use config::{Config, NotToml};
use grammar::Grammar;
use mergemap_language_core::{
    AdapterError, AnalyzerMessageSeverity, Capability, CapabilityName, CapabilityReport,
    Descriptor, Diagnostic, Extraction, FileFacts, FileKind, Id, LanguageAnalyzer, ProjectIndex,
    Resolution, SourceFile, Text,
};
use mergemap_parser_tree_sitter::{Limits, ParseError, Source};
use resolve::SETTINGS_FILE;
use serde::{Serialize, de::DeserializeOwned};

const ID: &str = "python";

// The kinds of file.
const PYTHON: &str = "python";
const SETTINGS: &str = "settings";

const EXTENSIONS: [&str; 2] = ["py", "pyi"];

const NOT_TOML: &str = "It isn't valid TOML.";
const NO_TOML_LINKS: &str = "Links from TOML files aren't read.";
const PARTLY_READ: &str = "The parser couldn't read part of this file.";
const NOT_READ: &str = "The parser couldn't read it.";

#[derive(Default)]
pub struct Python {
    grammar: Grammar,
}

impl LanguageAnalyzer for Python {
    fn descriptor(&self) -> Descriptor {
        let owned = |names: &[&str]| names.iter().map(ToString::to_string).collect();
        let kind = |id: &str, extensions: &[&str], filenames: &[&str]| FileKind {
            id: id.to_owned(),
            extensions: owned(extensions),
            filenames: owned(filenames),
        };
        Descriptor {
            id: Id::try_from(ID).expect("the ID isn't empty"),
            version: text(env!("ADAPTER_VERSION")),
            kinds: vec![
                kind(PYTHON, &EXTENSIONS, &[]),
                kind(SETTINGS, &[], &[SETTINGS_FILE]),
            ],
            capabilities: vec![CapabilityName::Syntax, CapabilityName::Semantics],
        }
    }

    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
        if file.kind == SETTINGS {
            return Ok(settings(Config::read(file.text)));
        }
        let source = Source::new(file.text, Limits::default()).map_err(unparsed)?;
        let tree = source.parse(&self.grammar.language).map_err(unparsed)?;
        let found = facts::read(&self.grammar, file.text, &tree);
        let has_facts = !found.declarations.is_empty() || !found.references.is_empty();
        let mut diagnostics = Vec::new();
        let mut syntax = Capability::Available;
        if let Some(first) = found.unread.first() {
            if !has_facts {
                return Err(failure(NOT_READ));
            }
            syntax = Capability::Partial(text(PARTLY_READ));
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
        Ok(Extraction {
            facts: FileFacts {
                declarations: found.declarations,
                references: found.references,
                calls: Some(found.calls),
                mentions: None,
                private: write(&found.module),
            },
            diagnostics,
            // How far the links got is for `resolve` to say.
            coverage: vec![CapabilityReport {
                capability: CapabilityName::Syntax,
                status: syntax,
            }],
        })
    }

    fn resolve(&self, project: &ProjectIndex<'_>) -> Result<Resolution, AdapterError> {
        Ok(resolve::resolve(project))
    }
}

/// Whether a file of this path has imports.
fn is_source(path: &str) -> bool {
    let extension = path.rsplit_once('.').map(|(_, extension)| extension);
    extension.is_some_and(|extension| {
        let mut known = EXTENSIONS.iter();
        known.any(|it| extension.eq_ignore_ascii_case(it))
    })
}

/// What a `pyproject.toml` gives: its settings, for `resolve` alone. One that isn't valid is no
/// problem to report, since a repository can hold it on purpose.
fn settings(read: Result<Config, NotToml>) -> Extraction {
    let syntax = match read {
        Ok(_) => Capability::Available,
        Err(NotToml) => Capability::Unavailable(text(NOT_TOML)),
    };
    let coverage = [
        (CapabilityName::Syntax, syntax),
        (
            CapabilityName::Semantics,
            Capability::Unavailable(text(NO_TOML_LINKS)),
        ),
    ];
    Extraction {
        facts: FileFacts {
            private: write(&read.unwrap_or_else(|NotToml| Config::unread())),
            ..FileFacts::default()
        },
        diagnostics: Vec::new(),
        coverage: coverage
            .map(|(capability, status)| CapabilityReport { capability, status })
            .into(),
    }
}

/// What `extract` keeps of a file for `resolve`: nothing when there is nothing to say.
fn write<T: Default + PartialEq + Serialize>(kept: &T) -> String {
    if *kept == T::default() {
        return String::new();
    }
    serde_json::to_string(kept).expect("it's plain data")
}

/// Reads what [`write`] gave.
fn read_back<T: Default + DeserializeOwned>(kept: &str) -> T {
    if kept.is_empty() {
        return T::default();
    }
    serde_json::from_str(kept).expect("this adapter wrote it")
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
