//! The adapters the engine runs, and which files each one claims.

use std::{collections::HashMap, fmt};

use mergemap_contracts::{Id, Producer};
use mergemap_language_core::{CapabilityName, LanguageAnalyzer};

use crate::{ENGINE_ID, http, index};

/// The adapters of one engine, in the order of their IDs.
pub struct Registry {
    adapters: Vec<Registered>,
}

pub(crate) struct Registered {
    pub analyzer: Box<dyn LanguageAnalyzer>,
    pub producer: Producer,
    pub capabilities: Vec<CapabilityName>,
    /// Kind IDs by file name, and by extension in lower case.
    filenames: HashMap<String, String>,
    extensions: HashMap<String, String>,
}

/// Why a set of adapters can't run together.
#[derive(Debug, Eq, PartialEq)]
pub enum RegistryError {
    /// Two adapters have this ID, or one has an ID the engine gives its own results.
    DuplicateId(Id),
    /// An adapter gives one file name or extension to two of its kinds.
    AmbiguousKind { adapter: Id, pattern: String },
}

impl fmt::Display for RegistryError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::DuplicateId(id) => write!(f, "The analyzer ID {id:?} is taken twice.", id = **id),
            Self::AmbiguousKind { adapter, pattern } => write!(
                f,
                "The adapter {adapter:?} gives {pattern:?} to two kinds of file.",
                adapter = **adapter
            ),
        }
    }
}

impl std::error::Error for RegistryError {}

impl Registry {
    pub fn new(adapters: Vec<Box<dyn LanguageAnalyzer>>) -> Result<Self, RegistryError> {
        let mut adapters = adapters
            .into_iter()
            .map(Registered::new)
            .collect::<Result<Vec<_>, _>>()?;
        adapters.sort_by(|a, b| a.producer.id.cmp(&b.producer.id));
        let ids: Vec<&Id> = adapters
            .iter()
            .map(|adapter| &adapter.producer.id)
            .collect();
        let taken = ids
            .windows(2)
            .find(|pair| pair[0] == pair[1])
            .map(|pair| pair[0])
            .or_else(|| {
                ids.iter().copied().find(|id| {
                    [ENGINE_ID, http::PRODUCER_ID, index::PRODUCER_ID].contains(&id.as_str())
                })
            });
        match taken {
            Some(id) => Err(RegistryError::DuplicateId(id.clone())),
            None => Ok(Self { adapters }),
        }
    }

    pub(crate) fn adapters(&self) -> &[Registered] {
        &self.adapters
    }
}

impl Registered {
    fn new(analyzer: Box<dyn LanguageAnalyzer>) -> Result<Self, RegistryError> {
        let descriptor = analyzer.descriptor();
        let mut filenames = HashMap::new();
        let mut extensions = HashMap::new();
        for kind in &descriptor.kinds {
            let names = kind.filenames.iter().cloned();
            let endings = kind
                .extensions
                .iter()
                .map(|ending| ending.to_ascii_lowercase());
            let taken = claim(&mut filenames, names, &kind.id)
                .or_else(|| claim(&mut extensions, endings, &kind.id));
            if let Some(pattern) = taken {
                return Err(RegistryError::AmbiguousKind {
                    adapter: descriptor.id,
                    pattern,
                });
            }
        }
        Ok(Self {
            analyzer,
            producer: Producer {
                id: descriptor.id,
                version: descriptor.version,
            },
            capabilities: descriptor.capabilities,
            filenames,
            extensions,
        })
    }

    /// The kind this adapter gives a path: by its exact file name, or else by the longest
    /// extension it ends in.
    pub fn kind_of(&self, path: &str) -> Option<&str> {
        let name = path.rsplit('/').next().unwrap_or(path);
        if let Some(kind) = self.filenames.get(name) {
            return Some(kind);
        }
        let name = name.to_ascii_lowercase();
        // From the first dot on, so the longest extension comes first.
        name.match_indices('.')
            .find_map(|(dot, _)| self.extensions.get(&name[dot + 1..]))
            .map(String::as_str)
    }
}

/// Gives each pattern to a kind, and returns the first one that another kind already has.
fn claim(
    kinds: &mut HashMap<String, String>,
    patterns: impl Iterator<Item = String>,
    kind: &str,
) -> Option<String> {
    for pattern in patterns {
        match kinds.get(&pattern) {
            Some(other) if other != kind => return Some(pattern),
            _ => kinds.insert(pattern, kind.to_owned()),
        };
    }
    None
}
