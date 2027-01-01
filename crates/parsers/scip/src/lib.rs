//! Reading a SCIP index: which symbols its documents use, where each is defined, and where that is
//! in a file's own text. It reads only the bytes and the texts it's handed, and names no language.
//!
//! The bytes are read twice. [`Index::read`] checks the whole form and keeps where things are, and
//! [`Index::uses_in`] reads a file's documents again once its text is there. So an index is
//! never in memory in a second form.

mod lines;
mod message;
mod symbol;
mod wire;

use std::{fmt, ops::Range, str};

use lines::{Lines, Place};
use message::{DocumentHeader, OccurrenceRecord};

/// Bytes that aren't a whole SCIP index.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct NotScip;

impl fmt::Display for NotScip {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("The bytes aren't a whole SCIP index.")
    }
}

impl std::error::Error for NotScip {}

/// A document that wasn't made from the text it's held against.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Mismatch;

impl fmt::Display for Mismatch {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("The document isn't of this text.")
    }
}

impl std::error::Error for Mismatch {}

/// A SCIP index whose form is checked. Nothing in it says which code it was made from.
#[derive(Debug)]
pub struct Index {
    bytes: Vec<u8>,
    /// In the order of their paths.
    documents: Vec<DocumentHeader>,
    /// In the order of their symbols.
    definitions: Vec<Definition>,
}

/// Where a symbol is defined. Its symbol is a place in the index's bytes, so none is copied.
#[derive(Clone, Debug)]
struct Definition {
    symbol: Range<u32>,
    /// The document's position in [`Index::documents`].
    document: u32,
    /// Whether it covers no text, as the symbol of a whole file does.
    is_empty: bool,
}

/// What an index's documents of one file use, in the bytes of its text.
#[derive(Debug, Default)]
pub struct Uses {
    /// In the order of their spans.
    uses: Vec<Use>,
    /// Where the index's positions can't be told from others.
    uncounted: Vec<Range<u32>>,
}

/// A place that uses a symbol which the index defines.
#[derive(Clone, Debug)]
pub struct Use {
    pub span: Range<u32>,
    pub target: Target,
}

/// Where a used symbol is defined.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Target {
    /// In this one document, whose path [`Index::path_of`] gives.
    Document {
        id: DocumentId,
        /// Whether the symbol stands for the whole file.
        is_file: bool,
    },
    /// In several, so nothing says which one is meant.
    Several,
}

/// A document of one index.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DocumentId(u32);

impl Index {
    /// Checks the form of a whole index.
    pub fn read(bytes: Vec<u8>) -> Result<Self, NotScip> {
        // Every place in it is kept as 32 bits.
        u32::try_from(bytes.len()).map_err(|_| NotScip)?;
        let mut documents = message::documents(&bytes)?;
        documents.sort_by(|a, b| bytes[a.path()].cmp(&bytes[b.path()]));
        let mut definitions = Vec::new();
        for (document, header) in (0..).zip(&documents) {
            for occurrence in message::occurrences(&bytes, header) {
                let occurrence = occurrence?;
                let symbol = str::from_utf8(&bytes[occurrence.symbol()]).map_err(|_| NotScip)?;
                if occurrence.is_definition && !symbol::is_local(symbol) {
                    definitions.push(Definition {
                        symbol: occurrence.symbol,
                        document,
                        is_empty: occurrence.range.is_empty(),
                    });
                }
            }
        }
        definitions
            .sort_unstable_by(|a, b| bytes[usizes(&a.symbol)].cmp(&bytes[usizes(&b.symbol)]));
        Ok(Self {
            bytes,
            documents,
            definitions,
        })
    }

    /// The documents with this path, which is one in most indexes.
    fn documents_at(&self, path: &str) -> impl Iterator<Item = &DocumentHeader> {
        let first = self
            .documents
            .partition_point(|header| self.bytes[header.path()] < *path.as_bytes());
        self.documents[first..]
            .iter()
            .take_while(move |header| self.bytes[header.path()] == *path.as_bytes())
    }

    pub fn path_of(&self, document: DocumentId) -> &str {
        self.text(self.documents[document.0 as usize].path())
    }

    /// Where a symbol is defined, or nothing for a local one and one that the index doesn't define.
    fn target_of(&self, symbol: &str) -> Option<Target> {
        let symbol = symbol.as_bytes();
        let of = |definition: &Definition| &self.bytes[usizes(&definition.symbol)];
        let first = self.definitions.partition_point(|it| of(it) < symbol);
        let all = self.definitions[first..]
            .iter()
            .take_while(|it| of(it) == symbol);
        let mut target = None;
        for definition in all {
            let id = DocumentId(definition.document);
            target = Some(match target {
                None => Target::Document {
                    id,
                    is_file: definition.is_empty,
                },
                Some(Target::Document { id: known, is_file })
                    if self.path_of(known) == self.path_of(id) =>
                {
                    Target::Document {
                        id: known,
                        is_file: is_file && definition.is_empty,
                    }
                }
                _ => return Some(Target::Several),
            });
        }
        target
    }

    /// Finds what the index uses in the file at a path, in its text: nothing when no document has
    /// that path, and one [`Uses`] for each encoding that its documents are in.
    ///
    /// It's a mismatch when a position isn't in the text, when a definition doesn't cover the name
    /// in its own symbol, or when a document holds another text. A text that passes can still be
    /// another one, since an edit can leave every definition where it was.
    pub fn uses_in(&self, path: &str, text: &str) -> Result<Vec<Uses>, Mismatch> {
        // The text is read once for each encoding, however many documents name the file.
        let mut read: Vec<(Lines, Vec<Use>)> = Vec::new();
        for header in self.documents_at(path) {
            let held = self.text(header.text());
            if !held.is_empty() && held != text {
                return Err(Mismatch);
            }
            let known = read
                .iter()
                .position(|(lines, _)| lines.encoding() == header.encoding);
            let known = match known {
                Some(known) => known,
                None => {
                    let lines = Lines::new(text, header.encoding).ok_or(Mismatch)?;
                    read.push((lines, Vec::new()));
                    read.len() - 1
                }
            };
            let (lines, uses) = &mut read[known];
            self.add_uses(header, text, lines, uses)?;
        }
        Ok(read
            .into_iter()
            .map(|(lines, mut uses)| {
                uses.sort_by_key(|it| (it.span.start, it.span.end));
                Uses {
                    uses,
                    uncounted: lines.uncounted(),
                }
            })
            .collect())
    }

    /// Adds what one document uses.
    fn add_uses(
        &self,
        header: &DocumentHeader,
        text: &str,
        lines: &Lines,
        uses: &mut Vec<Use>,
    ) -> Result<(), Mismatch> {
        for occurrence in message::occurrences(&self.bytes, header) {
            let OccurrenceRecord {
                symbol,
                range,
                is_definition,
            } = occurrence.map_err(|_| Mismatch)?;
            let span = match lines.place(&range) {
                Place::At(span) => span,
                Place::Uncounted => continue,
                Place::Outside => return Err(Mismatch),
            };
            let symbol = self.text(usizes(&symbol));
            if is_definition {
                let covered = &text[usizes(&span)];
                // A definition that covers no text, or several lines, isn't at its name.
                let is_named = !covered.is_empty() && !range.is_multiline();
                if is_named && symbol::plain_name(symbol).is_some_and(|name| name != covered) {
                    return Err(Mismatch);
                }
            } else if let Some(target) = self.target_of(symbol) {
                uses.push(Use { span, target });
            }
        }
        Ok(())
    }

    /// A text that [`Index::read`] has checked.
    fn text(&self, place: Range<usize>) -> &str {
        str::from_utf8(&self.bytes[place]).unwrap_or_default()
    }
}

impl Uses {
    /// Whether the index's positions can be told inside this span. Without it, a use that isn't
    /// found there may still be there.
    pub fn counts(&self, span: &Range<u32>) -> bool {
        let first = self.uncounted.partition_point(|it| it.end <= span.start);
        self.uncounted
            .get(first)
            .is_none_or(|it| span.end <= it.start)
    }

    /// What is used at exactly this span.
    pub fn at(&self, span: &Range<u32>) -> impl Iterator<Item = Target> {
        self.within(span)
            .filter(move |it| it.span == *span)
            .map(|it| it.target)
    }

    /// Every use inside this span.
    pub fn within(&self, span: &Range<u32>) -> impl Iterator<Item = &Use> {
        let first = self.uses.partition_point(|it| it.span.start < span.start);
        let (start, end) = (first, span.end);
        self.uses[start..]
            .iter()
            .take_while(move |it| it.span.start < end)
            .filter(move |it| it.span.end <= end)
    }
}

/// A kept place as one that indexes a slice. Every 32-bit number fits.
fn usizes(place: &Range<u32>) -> Range<usize> {
    place.start as usize..place.end as usize
}
