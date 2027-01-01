//! SCIP indexes: whether one matches a side of the comparison, and the links it then gives.
//!
//! An index says nothing of the code it was made from. So one is used only when the commit saved
//! beside it is a side's, and everything it says of that side's files fits their texts.

use std::{
    collections::{BTreeSet, HashMap},
    hash::{DefaultHasher, Hash, Hasher},
    mem,
    ops::Range,
};

use mergemap_contracts::{
    AnalyzerMessageSeverity, ByteSpan, DependencyEdgeKind, Id, ObjectId, Producer, Reference,
    ReferenceKind, Side, Text,
};
use mergemap_language_core::{Diagnostic, ResolvedEdge, ResolvedTarget};
use mergemap_parser_scip::{Index, Target, Uses};

use crate::{
    analysis::text,
    request::{Content, Revisions, SentFile, SentIndex},
};

/// The ID of whatever comes from an index, whichever tool made it. No adapter can have it.
pub(crate) const PRODUCER_ID: &str = "scip";

/// How much of a commit ID a message shows.
const SHORT_COMMIT: usize = 7;

const MIB: usize = 1024 * 1024;

/// A request's indexes, while its files still come.
pub(crate) struct Indexes {
    revisions: Revisions,
    /// The most bytes they can have together, for the message about one that has more.
    limit: usize,
    /// Each index, or why it isn't used.
    given: Vec<Result<Candidate, String>>,
}

/// An index that nothing speaks against so far.
struct Candidate {
    name: Text,
    commit: ObjectId,
    index: Index,
    digest: u64,
    /// The sides its commit is of: one, unless the comparison has the same commit twice.
    sides: Vec<Side>,
    /// What it uses in each file whose text it was checked against.
    read: HashMap<(Side, Id), Vec<Uses>>,
}

/// The indexes that match, once every file was there to check them.
pub(crate) struct MatchingIndexes {
    /// Its version covers each index and its side, since a snapshot goes by its analyzers' versions.
    pub producer: Producer,
    matching: Vec<Candidate>,
}

impl Indexes {
    pub fn new(revisions: Revisions, limit: usize) -> Self {
        Self {
            revisions,
            limit,
            given: Vec::new(),
        }
    }

    /// Takes an index, and checks what can be checked before any file is there.
    pub fn add(&mut self, sent: SentIndex) {
        let candidate = self.candidate(sent);
        self.given.push(candidate);
    }

    fn candidate(&self, sent: SentIndex) -> Result<Candidate, String> {
        let SentIndex {
            name,
            commit,
            bytes,
        } = sent;
        let shown = name.as_str();
        let bytes = bytes.ok_or_else(|| {
            format!(
                "The index {shown} is too large, so it isn't used. All indexes together can take {} MiB.",
                self.limit / MIB
            )
        })?;
        let mut hasher = DefaultHasher::new();
        bytes.hash(&mut hasher);
        let index = Index::read(bytes)
            .map_err(|_| format!("The index {shown} can't be read as SCIP, so it isn't used."))?;
        let commit = commit.ok_or_else(|| {
            format!(
                "The index {shown} has no commit ID saved beside it, so nothing shows that it matches. It isn't used."
            )
        })?;
        let Revisions { base, head } = &self.revisions;
        let sides: Vec<Side> = [(Side::Old, base), (Side::New, head)]
            .into_iter()
            .filter(|(_, revision)| **revision == commit)
            .map(|(side, _)| side)
            .collect();
        if sides.is_empty() {
            return Err(format!(
                "The index {shown} doesn't match this review, so it isn't used. It was made from {}, and the review compares {} with {}.",
                short(&commit),
                short(base),
                short(head)
            ));
        }
        for side in &sides {
            side.hash(&mut hasher);
        }
        Ok(Candidate {
            name,
            commit,
            index,
            digest: hasher.finish(),
            sides,
            read: HashMap::new(),
        })
    }

    /// Holds each index against the text of one file. It has to come before that text is let go.
    pub fn check(&mut self, file: &SentFile) {
        let Content::Text(text) = &file.content else {
            return;
        };
        for given in &mut self.given {
            let Ok(candidate) = given else {
                continue;
            };
            if !candidate.sides.contains(&file.side) {
                continue;
            }
            let documents = candidate.index.documents_at(&file.path);
            let found: Result<Vec<Uses>, _> = documents.map(|it| it.uses_in(text)).collect();
            match found {
                Ok(uses) if uses.is_empty() => {}
                Ok(uses) => {
                    candidate.read.insert((file.side, file.id.clone()), uses);
                }
                Err(_) => {
                    *given = Err(format!(
                        "The index {} doesn't match the files of {}, so it isn't used. The first that differs is {}.",
                        candidate.name.as_str(),
                        short(&candidate.commit),
                        file.path.as_str()
                    ));
                }
            }
        }
    }

    /// The indexes to use, and a warning for each of the others.
    pub fn settle(&mut self) -> (MatchingIndexes, Vec<Diagnostic>) {
        let mut matching = Vec::new();
        let mut warnings = Vec::new();
        for given in mem::take(&mut self.given) {
            let refused = match given {
                Ok(candidate) if candidate.read.is_empty() => format!(
                    "The index {} names no file that could be checked, so it isn't used. Run the indexer at the top of the repository.",
                    candidate.name.as_str()
                ),
                Ok(candidate) => {
                    matching.push(candidate);
                    continue;
                }
                Err(refused) => refused,
            };
            warnings.push(Diagnostic {
                severity: AnalyzerMessageSeverity::Warning,
                message: text(refused),
                span: None,
            });
        }
        let producer = Producer {
            id: Id::try_from(PRODUCER_ID).expect("the producer's ID isn't empty"),
            version: text(version_with(&matching)),
        };
        (MatchingIndexes { producer, matching }, warnings)
    }
}

/// The engine's version, with what tells one set of indexes from another.
fn version_with(matching: &[Candidate]) -> String {
    let engine = env!("ENGINE_VERSION");
    if matching.is_empty() {
        return engine.to_owned();
    }
    // In an order of their own, since the order they came in changes no link.
    let digests: BTreeSet<u64> = matching.iter().map(|it| it.digest).collect();
    let mut hasher = DefaultHasher::new();
    digests.hash(&mut hasher);
    format!("{engine}.{:016x}", hasher.finish())
}

impl MatchingIndexes {
    pub fn is_empty(&self) -> bool {
        self.matching.is_empty()
    }

    /// The links from one file's references, each named by its position among them, or nothing when
    /// no index read the file.
    ///
    /// An index read a file when it was checked against the file's text, and when the place of every
    /// reference can be counted in it. So a link that isn't here is one the index doesn't have.
    /// `files` holds the side's files by their paths.
    pub fn links_from(
        &self,
        (side, id, path): (Side, &Id, &str),
        references: &[&Reference],
        files: &HashMap<&str, &Id>,
    ) -> Option<Vec<ResolvedEdge>> {
        let key = (side, id.clone());
        let read: Vec<(&Index, &Uses)> = self
            .matching
            .iter()
            .flat_map(|it| {
                it.read
                    .get(&key)
                    .into_iter()
                    .flatten()
                    .map(|uses| (&it.index, uses))
            })
            .filter(|(_, uses)| references.iter().all(|it| uses.counts(&range_of(&it.span))))
            .collect();
        if read.is_empty() {
            return None;
        }
        let mut links = Vec::new();
        for (position, reference) in references.iter().enumerate() {
            for (index, uses) in &read {
                // No path that leads out of the repository is a file of the side.
                let target = path_from(index, uses, reference)
                    .filter(|target| *target != path)
                    .and_then(|target| files.get(target));
                if let Some(target) = target {
                    links.push(ResolvedEdge {
                        source: id.clone(),
                        reference: position,
                        kind: match reference.kind {
                            ReferenceKind::Call => DependencyEdgeKind::Calls,
                            ReferenceKind::Import => DependencyEdgeKind::Imports,
                        },
                        target: ResolvedTarget::File((*target).clone()),
                    });
                }
            }
        }
        Some(links)
    }
}

/// The path of the one document a reference leads to, by one index.
fn path_from<'i>(index: &'i Index, uses: &Uses, reference: &Reference) -> Option<&'i str> {
    let span = range_of(&reference.span);
    let targets: Vec<Target> = match reference.kind {
        ReferenceKind::Call => uses.at(&span).collect(),
        // The imported names lead to where each is declared, and the file's own symbol to the file
        // that the import names.
        ReferenceKind::Import => uses
            .within(&span)
            .map(|it| it.target)
            .filter(|it| matches!(it, Target::Document { is_file: true, .. }))
            .collect(),
    };
    let mut paths = targets.into_iter().map(|target| match target {
        Target::Document { id, .. } => Some(index.path_of(id)),
        Target::Several => None,
    });
    let first = paths.next()??;
    paths.all(|path| path == Some(first)).then_some(first)
}

fn range_of(span: &ByteSpan) -> Range<u32> {
    span.start..span.end
}

fn short(commit: &ObjectId) -> &str {
    &commit.as_str()[..SHORT_COMMIT]
}
