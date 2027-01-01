//! Running the adapters over a request's files. A bad result from an adapter costs only that
//! result, and never reads as `available`.

use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    mem,
    num::NonZero,
    panic::{AssertUnwindSafe, catch_unwind},
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
};

use mergemap_contracts::{
    AnalyzerMessage, AnalyzerMessageSeverity, ByteSpan, Capabilities, Capability, Coverage,
    CoverageScope, DependencyEdge, DependencyEdgeStatus, DependencyEdgeTarget, FileSide, FileSpan,
    Id, Producer, Reference, Side, SpannedEdge, Text,
};
use mergemap_language_core::{
    AdapterError, CapabilityName, CapabilityReport, Diagnostic, Extraction, FileFacts, Place,
    ProjectFile, ProjectIndex, Resolution, ResolvedEdge, ResolvedTarget, SourceFile,
};

use crate::{
    ENGINE_ID,
    cache::{Cache, Extracted, Key},
    facts::{self, FactsLine, json_length},
    http::{self, HttpLinks, HttpResults, SpecificationRead, Specifications, read_specification},
    index::{Indexes, MatchingIndexes},
    registry::{Registered, Registry},
    request::{Content, SentFile, SentIndex},
};

// Why the engine refuses what an adapter returned.
const BAD_SPAN: &str = "It returned a span that isn't one of the file's.";
const BAD_CAPABILITY: &str = "It reported a capability its descriptor doesn't declare.";
const BAD_FILE: &str = "It named a file that isn't on this side.";
const BAD_REFERENCE: &str = "It linked a reference that doesn't exist.";
const PANICKED: &str = "It stopped unexpectedly.";

// What an answer leaves out, since no line can hold it.
const LOST_FACT: &str = "Something in this file has a name that is too long to report.";
const LOST_EDGE: &str = "A dependency of this file is too long to report.";

/// The text that waits before the adapters read it, in bytes. It's the size of the largest source
/// a parser takes, so files read side by side need no more memory than that one does.
const BATCH: usize = 2 * 1024 * 1024;

/// The same for the texts that may be API specifications, which wait apart so that no adapter waits for
/// one. It's the size of the largest file, since their reader needs little more memory than the text,
/// and a repository often has several large ones side by side.
const SPECIFICATION_BATCH: usize = 10 * 1024 * 1024;

/// The most files to read at once. The rest of the machine is for whoever else uses it.
const MOST_THREADS: usize = 4;

/// The results so far. It holds each file's facts, and its text only until the adapters read it.
pub(crate) struct Analysis<'r> {
    registry: &'r Registry,
    waiting: Vec<SentFile>,
    waiting_bytes: usize,
    /// Each text that may be a specification, once, with the place for what it is.
    waiting_specifications: Vec<(String, SpecificationRead)>,
    waiting_specification_bytes: usize,
    files: Vec<AnalyzedFile<'r>>,
    cache: Cache<'r>,
    indexes: Indexes,
    specifications: Specifications,
}

pub(crate) struct AnalyzedFile<'r> {
    pub id: Id,
    side: Side,
    pub path: Text,
    /// Why no adapter read the file, for one that none did.
    unread: &'static str,
    /// One for each adapter that claims the file, in the order of their IDs.
    readings: Vec<Reading<'r>>,
    /// The links of the indexes that read the file, or nothing when none did.
    indexed: Option<Vec<SpannedEdge>>,
    /// What its text is as an API specification, or nothing when it has none or can't be one.
    pub specification: Option<SpecificationRead>,
    http: HttpResults,
    diagnostics: Vec<(&'r Producer, Diagnostic)>,
}

/// A text for one adapter to read, or for the reader of API specifications, and the place for what it
/// gives.
enum Job<'a> {
    Adapter {
        adapter: &'a Registered,
        source: SourceFile<'a>,
        place: Extracted,
    },
    Specification {
        text: &'a str,
        place: SpecificationRead,
    },
}

/// One adapter's results for one file.
struct Reading<'r> {
    adapter: &'r Registered,
    extracted: Extracted,
    edges: Vec<SpannedEdge>,
    coverage: Vec<CapabilityReport>,
}

/// What the adapters found for one side as a whole.
#[derive(Default)]
struct SideResults<'r> {
    /// Each adapter's reports, by the root's path.
    roots: BTreeMap<String, Vec<(&'r Registered, Vec<CapabilityReport>)>>,
    diagnostics: Vec<(&'r Producer, Diagnostic)>,
    /// The adapters that linked nothing on this side, since they failed.
    failed: Vec<&'r Registered>,
}

/// A resolution the engine has checked, with its links as edges.
struct Resolved {
    edges: Vec<SpannedEdge>,
    diagnostics: Vec<(Place, Diagnostic)>,
    coverage: Vec<(Place, CapabilityReport)>,
}

impl<'r> Analysis<'r> {
    pub fn new(registry: &'r Registry, indexes: Indexes) -> Self {
        Self {
            registry,
            waiting: Vec::new(),
            waiting_bytes: 0,
            waiting_specifications: Vec::new(),
            waiting_specification_bytes: 0,
            files: Vec::new(),
            cache: Cache::default(),
            indexes,
            specifications: Specifications::default(),
        }
    }

    /// Takes one index, before the files it's checked against.
    pub fn add_index(&mut self, index: SentIndex) {
        self.indexes.add(index);
    }

    /// Takes one file. The adapters read it once enough text waits.
    pub fn add(&mut self, file: SentFile) {
        self.indexes.check(&file);
        let bytes = match &file.content {
            Content::Text(text) => text.len(),
            _ => 0,
        };
        if self.waiting_bytes + bytes > BATCH {
            self.extract_waiting();
        }
        self.waiting_bytes += bytes;
        self.waiting.push(file);
    }

    /// Extracts from the files that wait, and lets their texts go.
    fn extract_waiting(&mut self) {
        let waiting = mem::take(&mut self.waiting);
        self.waiting_bytes = 0;
        let mut jobs = Vec::new();
        let mut unread = Vec::with_capacity(waiting.len());
        for file in &waiting {
            let specification = self.specifications.place(file);
            let mut analyzed = AnalyzedFile {
                id: file.id.clone(),
                side: file.side,
                path: file.path.clone(),
                unread: match file.content {
                    Content::Text(_) => "No adapter reads this file.",
                    Content::Binary => "This file is binary.",
                    Content::Truncated => "This file is too large to read.",
                    Content::Inaccessible => "This file's text isn't available.",
                },
                readings: Vec::new(),
                indexed: None,
                specification: specification.as_ref().map(|(place, _)| Arc::clone(place)),
                http: HttpResults::default(),
                diagnostics: Vec::new(),
            };
            if let Content::Text(text) = &file.content {
                for adapter in self.registry.adapters() {
                    if let Some(kind) = adapter.kind_of(&file.path) {
                        let place = self.cache.place(Key {
                            blob: file.blob.clone(),
                            kind,
                            producer: &adapter.producer,
                        });
                        jobs.push(Job::Adapter {
                            adapter,
                            source: SourceFile { kind, text },
                            place: Extracted::clone(&place),
                        });
                        analyzed.readings.push(Reading {
                            adapter,
                            extracted: place,
                            edges: Vec::new(),
                            coverage: Vec::new(),
                        });
                    }
                }
            }
            self.files.push(analyzed);
            unread.push(specification.filter(|(_, is_new)| *is_new));
        }
        run(&jobs);
        let first = self.files.len() - waiting.len();
        for file in &mut self.files[first..] {
            file.report();
        }
        for (file, place) in waiting.into_iter().zip(unread) {
            let (Content::Text(text), Some((place, _))) = (file.content, place) else {
                continue;
            };
            if self.waiting_specification_bytes + text.len() > SPECIFICATION_BATCH {
                self.waiting_specification_bytes = 0;
                read_all(&mem::take(&mut self.waiting_specifications));
            }
            self.waiting_specification_bytes += text.len();
            self.waiting_specifications.push((text, place));
        }
    }

    /// Resolves both sides, and gives every result: the files in the order they came, then the
    /// project roots, then what is about no file.
    pub fn finish(mut self, request_id: &Id) -> Vec<AnalyzerMessage> {
        self.extract_waiting();
        let (indexes, refused) = self.indexes.settle();
        // Only the detector needs the specifications, so they're read while the adapters link the files.
        let specifications = mem::take(&mut self.waiting_specifications);
        let mut sides = thread::scope(|scope| {
            let read = || read_all(&specifications);
            let helper = thread::Builder::new().spawn_scoped(scope, read);
            let sides = [Side::Old, Side::New].map(|side| (side, self.resolve(side)));
            if helper.is_err() {
                read();
            }
            sides
        });
        let [(_, old), (_, new)] = &mut sides;
        old.cover_roots_of(new);
        new.cover_roots_of(old);
        self.link_by(&indexes);
        let detector = http::producer();
        let failed = self.link_http(&detector);
        let has_links = self.files.iter().any(|file| file.http.links.is_some());
        let mut messages = Vec::new();
        for file in self.files {
            file.write(request_id, &indexes.producer, &detector, &mut messages);
        }
        for (side, results) in &sides {
            for (path, reports) in &results.roots {
                let reports: Vec<_> = reports
                    .iter()
                    .map(|(adapter, reports)| (*adapter, reports.as_slice()))
                    .collect();
                let scope = CoverageScope::Root { path: path.clone() };
                messages.push(AnalyzerMessage::Coverage {
                    request_id: request_id.clone(),
                    side: *side,
                    coverage: coverage(scope, &reports, &[], "No adapter reads this root."),
                });
            }
        }
        for (_, results) in sides {
            for (producer, found) in results.diagnostics {
                messages.push(diagnostic(request_id, None, producer, found));
            }
        }
        for found in refused {
            messages.push(diagnostic(request_id, None, &indexes.producer, found));
        }
        if let Some(found) = failed {
            messages.push(diagnostic(request_id, None, &detector, found));
        }
        let engine = Producer {
            id: Id::try_from(ENGINE_ID).expect("the engine's ID isn't empty"),
            version: text(env!("ENGINE_VERSION").to_owned()),
        };
        let adapters = self.registry.adapters().iter();
        messages.push(AnalyzerMessage::Complete {
            request_id: request_id.clone(),
            analyzers: std::iter::once(engine)
                .chain(adapters.map(|adapter| adapter.producer.clone()))
                .chain(has_links.then_some(detector))
                .chain((!indexes.is_empty()).then(|| indexes.producer.clone()))
                .collect(),
        });
        messages
    }

    /// Adds what the indexes say of the references that the adapters found.
    fn link_by(&mut self, indexes: &MatchingIndexes) {
        if indexes.is_empty() {
            return;
        }
        let mut of_side = HashMap::from([Side::Old, Side::New].map(|side| (side, HashMap::new())));
        for file in &self.files {
            let files = of_side.entry(file.side).or_default();
            files.insert(file.path.as_str(), &file.id);
        }
        let indexed: Vec<_> = self
            .files
            .iter()
            .map(|file| file.links_by(indexes, &of_side[&file.side]))
            .collect();
        for (file, links) in self.files.iter_mut().zip(indexed) {
            file.indexed = links;
        }
    }

    /// Adds what the HTTP detector finds over both sides, and returns what to say when it failed.
    fn link_http(&mut self, detector: &Producer) -> Option<Diagnostic> {
        let of_side = |side| move |file: &&AnalyzedFile<'r>| file.side == side;
        let [old, new] = [Side::Old, Side::New]
            .map(|side| self.files.iter().filter(of_side(side)).collect::<Vec<_>>());
        let (results, failed) = self.specifications.link(detector, [&old, &new]);
        let [mut old, mut new] = results.map(Vec::into_iter);
        for file in &mut self.files {
            let results = match file.side {
                Side::Old => &mut old,
                Side::New => &mut new,
            };
            file.http = results.next().expect("each file of a side has results");
        }
        failed
    }

    /// Runs every adapter over one side, and adds what each found to its files.
    fn resolve(&mut self, side: Side) -> SideResults<'r> {
        let mut results = SideResults::default();
        let positions: HashMap<Id, usize> = (0..)
            .zip(&self.files)
            .filter(|(_, file)| file.side == side)
            .map(|(position, file)| (file.id.clone(), position))
            .collect();
        if positions.is_empty() {
            return results;
        }
        for adapter in self.registry.adapters() {
            match self.resolve_with(adapter, side, &positions) {
                Ok(resolved) => self.keep(adapter, resolved, &positions, &mut results),
                Err(error) => {
                    self.lose_semantics(adapter, side);
                    results.failed.push(adapter);
                    let message = format!(
                        "The adapter {:?} failed to link the files of the {side} side. {error}",
                        *adapter.producer.id
                    );
                    results
                        .diagnostics
                        .push((&adapter.producer, failure(message)));
                }
            }
        }
        results
    }

    /// Runs one adapter over one side, and checks what it returns.
    fn resolve_with(
        &self,
        adapter: &Registered,
        side: Side,
        positions: &HashMap<Id, usize>,
    ) -> Result<Resolved, AdapterError> {
        let of_side = self.files.iter().filter(|file| file.side == side);
        let files: Vec<ProjectFile<'_>> = of_side
            .map(|file| ProjectFile {
                id: &file.id,
                path: &file.path,
                facts: file.facts_from(adapter),
            })
            .collect();
        let index = ProjectIndex {
            side,
            files: &files,
        };
        let Resolution {
            edges,
            diagnostics,
            coverage,
        } = guarded(|| adapter.analyzer.resolve(&index))?;

        let file_of = |id: &Id| match positions.get(id) {
            Some(position) => Ok(&self.files[*position]),
            None => Err(refused(BAD_FILE)),
        };
        for (place, diagnostic) in &diagnostics {
            let facts = match place {
                Place::File(id) => file_of(id)?.facts_from(adapter),
                Place::Root(_) => None,
            };
            // The text is gone by now, so the only spans to trust are the ones checked before.
            let is_known = |span: &ByteSpan| {
                facts.is_some_and(|facts| facts.references.iter().any(|known| known.span == *span))
            };
            if diagnostic.span.as_ref().is_some_and(|span| !is_known(span)) {
                return Err(refused(BAD_SPAN));
            }
        }
        for (place, report) in &coverage {
            if let Place::File(id) = place {
                file_of(id)?;
            }
            check_capability(adapter, report)?;
        }
        let mut linked = Vec::new();
        for link in edges {
            if let ResolvedTarget::File(id) | ResolvedTarget::Candidate(id) = &link.target {
                file_of(id)?;
            }
            let facts = file_of(&link.source)?.facts_from(adapter);
            let reference = facts
                .and_then(|facts| facts.references.get(link.reference))
                .ok_or_else(|| refused(BAD_REFERENCE))?;
            linked.push((
                edge(&adapter.producer, link, &reference.name),
                reference.span,
                Vec::new(),
            ));
        }
        Ok(Resolved {
            edges: joined(linked),
            diagnostics,
            coverage,
        })
    }

    /// Adds one adapter's checked links and reports to the files and roots they're about.
    fn keep(
        &mut self,
        adapter: &'r Registered,
        resolved: Resolved,
        positions: &HashMap<Id, usize>,
        results: &mut SideResults<'r>,
    ) {
        for spanned in resolved.edges {
            let file = &mut self.files[positions[&spanned.edge.source_file_id]];
            if let Some(reading) = file.reading_from(adapter) {
                reading.edges.push(spanned);
            }
        }
        for (place, found) in resolved.diagnostics {
            let diagnostics = match place {
                Place::File(id) => &mut self.files[positions[&id]].diagnostics,
                Place::Root(_) => &mut results.diagnostics,
            };
            diagnostics.push((&adapter.producer, found));
        }
        let mut roots: BTreeMap<String, Vec<CapabilityReport>> = BTreeMap::new();
        for (place, report) in resolved.coverage {
            match place {
                Place::File(id) => {
                    let file = &mut self.files[positions[&id]];
                    // A file the adapter has no facts for keeps the reason it already has.
                    if let Some(reading) = file.reading_from(adapter)
                        && reading.facts().is_some()
                    {
                        reading.coverage.push(report);
                    }
                }
                Place::Root(path) => roots.entry(path).or_default().push(report),
            }
        }
        for (path, reports) in roots {
            results
                .roots
                .entry(path)
                .or_default()
                .push((adapter, reports));
        }
    }

    /// Records that an adapter linked nothing on a side, whatever its files said before.
    fn lose_semantics(&mut self, adapter: &Registered, side: Side) {
        let of_side = self.files.iter_mut().filter(|file| file.side == side);
        for reading in of_side.filter_map(|file| file.reading_from(adapter)) {
            reading
                .coverage
                .retain(|report| report.capability != CapabilityName::Semantics);
            reading.coverage.push(lost_semantics(adapter));
        }
    }
}

impl SideResults<'_> {
    /// Says of each root that an adapter named on the other side alone, since it failed on this
    /// one, that its links are missing here. The root's record would show the other side alone.
    fn cover_roots_of(&mut self, other: &Self) {
        for (path, reports) in &other.roots {
            for (adapter, _) in reports {
                let mut failed = self.failed.iter();
                if let Some(adapter) = failed.find(|it| it.producer.id == adapter.producer.id) {
                    let root = self.roots.entry(path.clone()).or_default();
                    root.push((adapter, vec![lost_semantics(adapter)]));
                }
            }
        }
    }
}

fn lost_semantics(adapter: &Registered) -> CapabilityReport {
    CapabilityReport {
        capability: CapabilityName::Semantics,
        status: Capability::Unavailable(text(format!(
            "The adapter {:?} failed to link this side's files.",
            *adapter.producer.id
        ))),
    }
}

impl<'r> AnalyzedFile<'r> {
    /// Says what each adapter that read the file found and covered, or why it has no result.
    fn report(&mut self) {
        for reading in &mut self.readings {
            let adapter = reading.adapter;
            let id = &*adapter.producer.id;
            match reading.result() {
                Ok(extraction) => {
                    let found = extraction.diagnostics.iter();
                    self.diagnostics
                        .extend(found.map(|it| (&adapter.producer, it.clone())));
                    reading.coverage = extraction.coverage.clone();
                }
                Err(error) => {
                    let message = format!("The adapter {id:?} failed on this file. {error}");
                    self.diagnostics.push((&adapter.producer, failure(message)));
                    let failed = text(format!("The adapter {id:?} failed on this file."));
                    let failed = adapter
                        .capabilities
                        .iter()
                        .map(|capability| CapabilityReport {
                            capability: *capability,
                            status: Capability::Unavailable(failed.clone()),
                        });
                    reading.coverage = failed.collect();
                }
            }
        }
    }

    fn reading_from(&mut self, adapter: &Registered) -> Option<&mut Reading<'r>> {
        let mut readings = self.readings.iter_mut();
        readings.find(|reading| reading.adapter.producer.id == adapter.producer.id)
    }

    fn facts_from(&self, adapter: &Registered) -> Option<&FileFacts> {
        let mut readings = self.readings.iter();
        readings
            .find(|reading| reading.adapter.producer.id == adapter.producer.id)
            .and_then(Reading::facts)
    }

    /// What the adapter that hands over calls found here, with how far it got.
    pub fn facts_with_calls(&self) -> Option<(&[CapabilityReport], &FileFacts)> {
        self.readings.iter().find_map(|reading| {
            let facts = reading.facts()?;
            facts.calls.as_ref()?;
            Some((reading.coverage.as_slice(), facts))
        })
    }

    /// What the indexes link here that no adapter does, or nothing when none of them read the file. An
    /// adapter's guess at the same file counts as its link, so one reference never counts twice.
    fn links_by(
        &self,
        indexes: &MatchingIndexes,
        files: &HashMap<&str, &Id>,
    ) -> Option<Vec<SpannedEdge>> {
        let facts = self.readings.iter().filter_map(Reading::facts);
        let references: Vec<&Reference> = facts.flat_map(|facts| &facts.references).collect();
        let links = indexes.links_from((self.side, &self.id, &self.path), &references, files)?;
        let edges = self.readings.iter().flat_map(|reading| &reading.edges);
        let known: HashSet<_> = edges
            .flat_map(|it| {
                it.spans
                    .iter()
                    .map(|span| (it.edge.kind, &it.edge.target, *span))
            })
            .collect();
        let linked = links.into_iter().filter_map(|link| {
            let reference = references[link.reference];
            let edge = edge(&indexes.producer, link, &reference.name);
            let is_new = !known.contains(&(edge.kind, &edge.target, reference.span));
            is_new.then_some((edge, reference.span, Vec::new()))
        });
        Some(joined(linked))
    }

    /// The file's messages: each adapter's facts, what the indexes link, what the HTTP detector does,
    /// the diagnostics, then the one coverage record.
    fn write(
        mut self,
        request_id: &Id,
        indexer: &Producer,
        detector: &Producer,
        messages: &mut Vec<AnalyzerMessage>,
    ) {
        for reading in &mut self.readings {
            let edges = mem::take(&mut reading.edges);
            let Some(facts) = reading.facts() else {
                continue;
            };
            let message = |line: FactsLine| AnalyzerMessage::Facts {
                request_id: request_id.clone(),
                file_id: self.id.clone(),
                side: self.side,
                producer: reading.adapter.producer.clone(),
                declarations: line.declarations,
                references: line.references,
                edges: line.edges,
                links_complete: None,
            };
            let empty = json_length(&message(FactsLine::default()));
            let split = facts::split(empty, &facts.declarations, &facts.references, edges);
            messages.extend(split.lines.into_iter().map(message));
            for (is_lost, capability, reason) in [
                (split.lost_fact, CapabilityName::Syntax, LOST_FACT),
                (split.lost_edge, CapabilityName::Semantics, LOST_EDGE),
            ] {
                if is_lost {
                    reading.coverage.push(CapabilityReport {
                        capability,
                        status: Capability::Partial(text(reason.to_owned())),
                    });
                }
            }
        }
        if let Some(edges) = self.indexed.take() {
            let message = |line: FactsLine| AnalyzerMessage::Facts {
                request_id: request_id.clone(),
                file_id: self.id.clone(),
                side: self.side,
                producer: indexer.clone(),
                declarations: line.declarations,
                references: line.references,
                edges: line.edges,
                links_complete: None,
            };
            let split = facts::split(json_length(&message(FactsLine::default())), &[], &[], edges);
            // These messages say the file's links are all here. With one that no line can hold,
            // the file counts as one that no index read.
            if !split.lost_edge {
                messages.extend(split.lines.into_iter().map(message));
            }
        }
        let mut framework: Vec<_> = self.http.framework.take().into_iter().collect();
        if let Some(HttpLinks { edges, is_complete }) = self.http.links.take() {
            let message = |line: FactsLine, is_complete| AnalyzerMessage::Facts {
                request_id: request_id.clone(),
                file_id: self.id.clone(),
                side: self.side,
                producer: detector.clone(),
                declarations: line.declarations,
                references: line.references,
                edges: line.edges,
                links_complete: Some(is_complete),
            };
            // `false` is the longer of the two.
            let empty = json_length(&message(FactsLine::default(), false));
            let split = facts::split(empty, &[], &[], edges);
            if split.lost_edge {
                framework.push(Capability::Partial(text(LOST_EDGE.to_owned())));
            }
            let is_complete = is_complete && !split.lost_edge;
            let lines = split.lines.into_iter();
            messages.extend(lines.map(|line| message(line, is_complete)));
        }
        let reports: Vec<_> = self
            .readings
            .iter()
            .map(|reading| (reading.adapter, reading.coverage.as_slice()))
            .collect();
        let scope = CoverageScope::File {
            file_id: self.id.clone(),
        };
        let coverage = coverage(scope, &reports, &framework, self.unread);
        for (producer, found) in self.diagnostics {
            let file = FileSide {
                file_id: self.id.clone(),
                side: self.side,
            };
            messages.push(diagnostic(request_id, Some(file), producer, found));
        }
        messages.push(AnalyzerMessage::Coverage {
            request_id: request_id.clone(),
            side: self.side,
            coverage,
        });
    }
}

impl Reading<'_> {
    /// Nothing when the adapter failed on the file.
    fn facts(&self) -> Option<&FileFacts> {
        let extraction = self.result().as_ref().ok()?;
        Some(&extraction.facts)
    }

    fn result(&self) -> &Result<Extraction, AdapterError> {
        self.extracted
            .get()
            .expect("the adapter ran before anything asks for its result")
    }
}

/// Finds out what each text is as an API specification.
fn read_all(specifications: &[(String, SpecificationRead)]) {
    let jobs = specifications
        .iter()
        .map(|(text, place)| Job::Specification {
            text,
            place: Arc::clone(place),
        });
    run(&jobs.collect::<Vec<_>>());
}

/// Does every job, each text once, on this thread and on a few more when the system gives them.
fn run(jobs: &[Job<'_>]) {
    let next = AtomicUsize::new(0);
    let work = || {
        while let Some(job) = jobs.get(next.fetch_add(1, Ordering::Relaxed)) {
            match job {
                Job::Adapter {
                    adapter,
                    source,
                    place,
                } => {
                    place.get_or_init(|| extract(adapter, source));
                }
                Job::Specification { text, place } => {
                    place.get_or_init(|| read_specification(text));
                }
            }
        }
    };
    let threads = thread::available_parallelism().map_or(1, NonZero::get);
    let helpers = threads.min(MOST_THREADS).min(jobs.len()).saturating_sub(1);
    thread::scope(|scope| {
        for _ in 0..helpers {
            // Without a helper, this thread does its share.
            let _ = thread::Builder::new().spawn_scoped(scope, work);
        }
        work();
    });
}

/// Runs one adapter over a file's text, and checks what it returns.
fn extract(adapter: &Registered, file: &SourceFile<'_>) -> Result<Extraction, AdapterError> {
    let extraction = guarded(|| adapter.analyzer.extract(file))?;
    let declared = extraction.facts.declarations.iter().map(|it| &it.span);
    let referred = extraction.facts.references.iter().map(|it| &it.span);
    let diagnosed = extraction
        .diagnostics
        .iter()
        .filter_map(|it| it.span.as_ref());
    let mut spans = declared.chain(referred).chain(diagnosed);
    if spans.any(|span| file.slice(span).is_none()) {
        return Err(refused(BAD_SPAN));
    }
    for report in &extraction.coverage {
        check_capability(adapter, report)?;
    }
    Ok(extraction)
}

/// Calls an adapter, and turns a panic into an error that quotes nothing: a panic's message can
/// hold source text.
pub(crate) fn guarded<T>(
    call: impl FnOnce() -> Result<T, AdapterError>,
) -> Result<T, AdapterError> {
    catch_unwind(AssertUnwindSafe(call)).unwrap_or_else(|_| Err(refused(PANICKED)))
}

pub(crate) fn refused(reason: &str) -> AdapterError {
    AdapterError {
        message: reason.to_owned(),
    }
}

fn check_capability(adapter: &Registered, report: &CapabilityReport) -> Result<(), AdapterError> {
    if adapter.capabilities.contains(&report.capability) {
        Ok(())
    } else {
        Err(refused(BAD_CAPABILITY))
    }
}

/// A link's edge, its place in the source, and the places in other files that it goes through.
type Link = (DependencyEdge, ByteSpan, Vec<FileSpan>);

/// The same of an edge, with every place in its source.
type Links = (DependencyEdge, BTreeSet<ByteSpan>, Vec<FileSpan>);

/// One edge for the links with the same source and ID, in an order of their own.
pub(crate) fn joined(links: impl IntoIterator<Item = Link>) -> Vec<SpannedEdge> {
    let mut edges: BTreeMap<(Id, Id), Links> = BTreeMap::new();
    for (edge, span, through) in links {
        let (_, spans, via) = edges
            .entry((edge.source_file_id.clone(), edge.id.clone()))
            .or_insert_with(|| (edge, BTreeSet::new(), Vec::new()));
        spans.insert(span);
        via.extend(through);
    }
    edges
        .into_values()
        .map(|(edge, spans, mut via)| {
            let mut seen = HashSet::new();
            via.retain(|place| seen.insert(place.clone()));
            SpannedEdge {
                edge,
                spans: spans.into_iter().collect(),
                via,
            }
        })
        .collect()
}

/// The edge of one link. Its anchors stay empty, for whoever assembles the snapshot to fill.
pub(crate) fn edge(producer: &Producer, link: ResolvedEdge, name: &Text) -> DependencyEdge {
    let (target, status) = match link.target {
        ResolvedTarget::File(file_id) => (
            DependencyEdgeTarget::File { file_id },
            DependencyEdgeStatus::Resolved,
        ),
        ResolvedTarget::Candidate(file_id) => (
            DependencyEdgeTarget::File { file_id },
            DependencyEdgeStatus::Candidate,
        ),
        ResolvedTarget::Unresolved => (
            DependencyEdgeTarget::Unresolved {
                reference: name.clone(),
            },
            DependencyEdgeStatus::Unresolved,
        ),
    };
    let (target_kind, target_id) = match &target {
        DependencyEdgeTarget::File { file_id } => ("file", file_id.as_str()),
        DependencyEdgeTarget::Unresolved { reference } => ("unresolved", reference.as_str()),
    };
    // A JSON array, so no two sets of values give one ID. It leaves the side out, so a link that
    // is the same on both sides has one ID, and holds the status, so a guess is never one with a
    // proven link.
    let id = serde_json::json!([
        producer.id,
        link.kind,
        link.source,
        target_kind,
        target_id,
        status
    ]);
    DependencyEdge {
        id: Id::try_from(id.to_string()).expect("an array's text isn't empty"),
        kind: link.kind,
        source_file_id: link.source,
        target,
        status,
        old_status: None,
        producer: producer.clone(),
        anchors: Vec::new(),
    }
}

/// The five capabilities of one file or root, from the reports of the adapters that read it.
/// `framework` is what the engine itself adds to theirs, and `unread` says why there are none.
fn coverage(
    scope: CoverageScope,
    readings: &[(&Registered, &[CapabilityReport])],
    framework: &[Capability],
    unread: &str,
) -> Coverage {
    let status = |capability| {
        let detected = match capability {
            CapabilityName::Framework => framework,
            _ => &[],
        };
        if readings.is_empty() && detected.is_empty() {
            return Capability::Unavailable(text(unread.to_owned()));
        }
        let declared = readings
            .iter()
            .filter(|(adapter, _)| adapter.capabilities.contains(&capability));
        let statuses = declared.flat_map(|(adapter, reports)| {
            let mut given: Vec<Capability> = reports
                .iter()
                .filter(|report| report.capability == capability)
                .map(|report| report.status.clone())
                .collect();
            if given.is_empty() {
                let id = &*adapter.producer.id;
                given.push(Capability::Unavailable(text(format!(
                    "The adapter {id:?} doesn't say how far it got."
                ))));
            }
            given
        });
        combine(statuses.chain(detected.iter().cloned()))
    };
    Coverage {
        scope,
        capabilities: Capabilities {
            repository: Capability::Available,
            syntax: status(CapabilityName::Syntax),
            semantics: status(CapabilityName::Semantics),
            framework: status(CapabilityName::Framework),
            verification: Capability::Unavailable(text("The engine runs no checks.".to_owned())),
        },
    }
}

/// One status from several: `available` or `unavailable` when they all are, or else `partial`.
fn combine(statuses: impl Iterator<Item = Capability>) -> Capability {
    let (mut available, mut partial) = (false, false);
    let mut reasons: Vec<Text> = Vec::new();
    for status in statuses {
        let reason = match status {
            Capability::Available => {
                available = true;
                continue;
            }
            Capability::Partial(reason) => {
                partial = true;
                reason
            }
            Capability::Unavailable(reason) => reason,
        };
        if !reasons.contains(&reason) {
            reasons.push(reason);
        }
    }
    let reasons: Vec<&str> = reasons.iter().map(|reason| reason.as_str()).collect();
    match (available, reasons.is_empty()) {
        (true, true) => Capability::Available,
        (false, true) => {
            Capability::Unavailable(text("No adapter reports this capability.".to_owned()))
        }
        (false, false) if !partial => Capability::Unavailable(text(reasons.join(" "))),
        _ => Capability::Partial(text(reasons.join(" "))),
    }
}

fn failure(message: String) -> Diagnostic {
    Diagnostic {
        severity: AnalyzerMessageSeverity::Error,
        message: text(message),
        span: None,
    }
}

fn diagnostic(
    request_id: &Id,
    file: Option<FileSide>,
    producer: &Producer,
    found: Diagnostic,
) -> AnalyzerMessage {
    AnalyzerMessage::Diagnostic {
        request_id: request_id.clone(),
        severity: found.severity,
        message: found.message,
        file,
        span: found.span,
        producer: Some(producer.clone()),
    }
}

/// A sentence as contract text. Every one the engine writes has words of its own in it.
pub(crate) fn text(sentence: String) -> Text {
    Text::try_from(sentence).expect("a sentence isn't empty")
}
