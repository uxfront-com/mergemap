//! The HTTP detector over a request: it gives it both sides, and what it finds to the files.
//!
//! The detector comes after the adapters and adds to what they found. So whatever goes wrong in it
//! costs its own links, and nothing else.

use std::{collections::HashMap, sync::Arc};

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

/// The specifications of a request, each text read once, while its files still come.
#[derive(Default)]
pub(crate) struct Specifications {
    read: HashMap<ObjectId, Arc<Reading>>,
    /// Why one couldn't be read at all, which no text should manage.
    failure: Option<AdapterError>,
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
    /// What a file's text is as a specification, or nothing for one that can't be one. It has to come
    /// before that text is let go.
    pub fn read(&mut self, file: &SentFile) -> Option<Arc<Reading>> {
        let Content::Text(text) = &file.content else {
            return None;
        };
        if !can_be_specification(&file.path) {
            return None;
        }
        if let Some(reading) = self.read.get(&file.blob) {
            return Some(Arc::clone(reading));
        }
        match guarded(|| Ok(Reading::of(text))) {
            Ok(reading) => {
                let reading = Arc::new(reading);
                self.read.insert(file.blob.clone(), Arc::clone(&reading));
                Some(reading)
            }
            Err(error) => {
                self.failure = Some(error);
                None
            }
        }
    }

    /// Runs the detector over both sides, the old one first. It gives each side's results in the order
    /// of its files, and a message when it failed.
    pub fn link(
        &mut self,
        producer: &Producer,
        sides: [&[&AnalyzedFile<'_>]; 2],
    ) -> ([Vec<HttpResults>; 2], Option<Diagnostic>) {
        let found = match self.failure.take() {
            Some(error) => Err(error),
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
            reading: self.specification.as_deref(),
        }
    }

    fn concerns_http(&self) -> bool {
        let is_specification = self.specification.as_ref();
        self.facts_with_calls().is_some()
            || is_specification.is_some_and(|it| it.is_specification())
    }
}
