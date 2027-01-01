//! The HTTP detector over a request: it gives it both sides, and what it finds to the files.
//!
//! The detector comes after the adapters and adds to what they found. So whatever goes wrong in it
//! costs its own links, and nothing else.

use std::{
    collections::HashMap,
    sync::{Arc, OnceLock},
};

use mergemap_contracts::{
    AnalyzerMessageSeverity, Capability, DependencyEdgeKind, FileSpan, Id, ObjectId, Producer,
    SpannedEdge,
};
use mergemap_frameworks::{File, Found, Reading, Target, can_be_specification, detect};
use mergemap_language_core::{
    AdapterError, CapabilityName, Diagnostic, ResolvedEdge, ResolvedTarget,
};

use crate::{
    analysis::{AnalyzedFile, edge, guarded, joined, refused, text},
    request::{Content, SentFile},
};

/// The ID of the links between an HTTP call and its route. No adapter can have it.
pub(crate) const PRODUCER_ID: &str = "http";

/// Said of each file that the detector would have said something of.
const FAILED: &str = "The HTTP detector failed.";

/// What a text is as a specification, or the place where that will be. No text should make the reader
/// fail.
pub(crate) type SpecificationRead = Arc<OnceLock<Result<Reading, AdapterError>>>;

/// The specifications of a request, each text read once, while its files still come.
#[derive(Default)]
pub(crate) struct Specifications(HashMap<ObjectId, SpecificationRead>);

pub(crate) fn read_specification(text: &str) -> Result<Reading, AdapterError> {
    guarded(|| Ok(Reading::of(text)))
}

/// What the detector found in one file.
#[derive(Default)]
pub(crate) struct HttpResults {
    pub links: Option<HttpLinks>,
    pub framework: Option<Capability>,
}

pub(crate) struct HttpLinks {
    pub edges: Vec<SpannedEdge>,
    /// Whether each link that only the other side has is known to be gone.
    pub is_complete: bool,
}

pub(crate) fn producer() -> Producer {
    Producer {
        id: Id::try_from(PRODUCER_ID).expect("the producer's ID isn't empty"),
        version: text(env!("ENGINE_VERSION").to_owned()),
    }
}

impl Specifications {
    /// The place for what a file's text is, and whether it's new, or nothing for a file that can't be a
    /// specification.
    pub fn place(&mut self, file: &SentFile) -> Option<(SpecificationRead, bool)> {
        let has_text = matches!(file.content, Content::Text(_));
        (has_text && can_be_specification(&file.path)).then(|| {
            let is_new = !self.0.contains_key(&file.blob);
            let place = self.0.entry(file.blob.clone()).or_default();
            (Arc::clone(place), is_new)
        })
    }

    /// Runs the detector over both sides, the old one first. It gives each side's results in the order
    /// of its files, and a message when it failed.
    pub fn link(
        &self,
        producer: &Producer,
        sides: [&[&AnalyzedFile<'_>]; 2],
    ) -> ([Vec<HttpResults>; 2], Option<Diagnostic>) {
        let mut read = self.0.values().filter_map(|it| it.get());
        let found = match read.find_map(|it| it.as_ref().err()) {
            Some(error) => Err(refused(&error.message)),
            None => guarded(|| {
                let [old, new] = sides.map(|side| side.iter().map(|it| it.for_http()).collect());
                let (old, new): (Vec<_>, Vec<_>) = (old, new);
                let found = detect(&old, &new).map_err(|error| refused(&error.to_string()))?;
                let [old, new] = [0, 1].map(|at| results_of(producer, sides[at], &found[at]));
                Ok([old, new])
            }),
        };
        match found {
            Ok(results) => (results, None),
            Err(error) => {
                let failed = |file: &&AnalyzedFile<'_>| HttpResults {
                    links: None,
                    framework: file
                        .concerns_http()
                        .then(|| Capability::Unavailable(text(FAILED.to_owned()))),
                };
                let diagnostic = Diagnostic {
                    severity: AnalyzerMessageSeverity::Error,
                    message: text(format!("{FAILED} {error}")),
                    span: None,
                };
                let results = sides.map(|side| side.iter().map(failed).collect());
                (results, Some(diagnostic))
            }
        }
    }
}

fn results_of(
    producer: &Producer,
    files: &[&AnalyzedFile<'_>],
    found: &[Found],
) -> Vec<HttpResults> {
    let of_file = |(file, found): (&&AnalyzedFile<'_>, &Found)| {
        let links = found.links.as_ref().map(|links| {
            let facts = file.facts_with_calls().map(|(_, facts)| facts);
            let references = facts.map_or(&[][..], |facts| &facts.references);
            let edges = links.links.iter().map(|link| {
                let (target, name) = match &link.target {
                    Target::File(id) => (ResolvedTarget::File(id.clone()), None),
                    Target::Candidate(id) => (ResolvedTarget::Candidate(id.clone()), None),
                    Target::Unanswered(name) => (ResolvedTarget::Unresolved, Some(name)),
                };
                let reference = &references[link.reference];
                let resolved = ResolvedEdge {
                    source: file.id.clone(),
                    reference: link.reference,
                    kind: DependencyEdgeKind::Http,
                    target,
                };
                let edge = edge(producer, resolved, name.unwrap_or(&reference.name));
                let via = link.via.iter().map(|(file_id, span)| FileSpan {
                    file_id: file_id.clone(),
                    span: *span,
                });
                (edge, reference.span, via.collect())
            });
            HttpLinks {
                edges: joined(edges),
                is_complete: links.is_complete,
            }
        });
        HttpResults {
            links,
            framework: found.framework.clone(),
        }
    };
    files.iter().zip(found).map(of_file).collect()
}

impl AnalyzedFile<'_> {
    fn for_http(&self) -> File<'_> {
        let read = self.facts_with_calls();
        File {
            id: &self.id,
            path: &self.path,
            facts: read.map(|(_, facts)| facts),
            is_whole: read.is_some_and(|(coverage, _)| {
                let mut syntax = coverage
                    .iter()
                    .filter(|it| it.capability == CapabilityName::Syntax);
                syntax.all(|it| it.status == Capability::Available)
            }),
            reading: self.reading(),
        }
    }

    fn reading(&self) -> Option<&Reading> {
        self.specification.as_ref()?.get()?.as_ref().ok()
    }

    fn concerns_http(&self) -> bool {
        let is_specification = self.reading().is_some_and(Reading::is_specification);
        self.facts_with_calls().is_some() || is_specification
    }
}
