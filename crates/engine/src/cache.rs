//! What the adapters gave for the texts of one request, so a file that both sides share is read once.

use std::{collections::HashMap, rc::Rc};

use mergemap_contracts::{ObjectId, Producer};
use mergemap_language_core::{AdapterError, Extraction};

/// Everything a result depends on. Neither a path nor an owner is part of it.
#[derive(Eq, Hash, PartialEq)]
pub(crate) struct Key<'r> {
    pub blob: ObjectId,
    /// The kind the adapter gives the file, since one text can be read in several ways.
    pub kind: &'r str,
    /// The adapter's ID, and its version, which covers its grammars and its rules.
    pub producer: &'r Producer,
}

/// A failure is kept too, so a file that takes long to fail takes it once.
pub(crate) type Extracted = Rc<Result<Extraction, AdapterError>>;

#[derive(Default)]
pub(crate) struct Cache<'r>(HashMap<Key<'r>, Extracted>);

impl<'r> Cache<'r> {
    /// The result for a key, made only when there is none yet.
    pub fn get_or(
        &mut self,
        key: Key<'r>,
        extract: impl FnOnce() -> Result<Extraction, AdapterError>,
    ) -> Extracted {
        Rc::clone(self.0.entry(key).or_insert_with(|| Rc::new(extract())))
    }
}

#[cfg(test)]
mod tests {
    use mergemap_contracts::{Id, Text};

    use super::*;

    #[test]
    fn each_part_of_the_key_misses() {
        let producer = |id: &str, version: &str| Producer {
            id: Id::try_from(id).unwrap(),
            version: Text::try_from(version).unwrap(),
        };
        let blob = |digit: &str| ObjectId::try_from(digit.repeat(40)).unwrap();
        let first = producer("a", "1");
        let [other_id, other_version] = [producer("b", "1"), producer("a", "2")];
        let key = |blob, kind, producer| Key {
            blob,
            kind,
            producer,
        };
        let mut calls = 0;
        let mut cache = Cache::default();
        for (key, expected) in [
            (key(blob("a"), "ts", &first), 1),
            (key(blob("a"), "ts", &first), 1),
            (key(blob("b"), "ts", &first), 2),
            (key(blob("a"), "tsx", &first), 3),
            (key(blob("a"), "ts", &other_id), 4),
            (key(blob("a"), "ts", &other_version), 5),
            (key(blob("a"), "ts", &first), 5),
        ] {
            let _ = cache.get_or(key, || {
                calls += 1;
                Ok(Extraction::default())
            });
            assert_eq!(calls, expected);
        }
    }
}
