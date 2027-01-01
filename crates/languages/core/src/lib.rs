//! What a language adapter implements, and the types that cross between it and the engine.
//!
//! The engine calls [`LanguageAnalyzer::extract`] once for each text of the files an adapter
//! claims, and shares the result between files with the same blob and kind. Then it calls
//! [`LanguageAnalyzer::resolve`] once for each side of the comparison. An adapter reads only what
//! it's handed. It opens no file, starts no process and writes nothing to standard output.

use std::fmt;

pub use mergemap_contracts::{
    AnalyzerMessageSeverity, ByteSpan, Capability, Declaration, DeclarationKind,
    DependencyEdgeKind, Id, Reference, ReferenceKind, Side, Text,
};

/// Reads the files of one language.
pub trait LanguageAnalyzer: Send + Sync {
    /// Who the adapter is and what it reads. The engine asks once, when it starts.
    fn descriptor(&self) -> Descriptor;

    /// Reads one file by itself. The result depends only on the file's kind and text and on the
    /// adapter's version, so it can be cached by them.
    fn extract(&self, file: &SourceFile<'_>) -> Result<Extraction, AdapterError>;

    /// Links the references of one side's files. It isn't called for a side with no files.
    fn resolve(&self, project: &ProjectIndex<'_>) -> Result<Resolution, AdapterError>;
}

/// Who an adapter is and what it reads.
#[derive(Clone, Debug)]
pub struct Descriptor {
    pub id: Id,
    /// Covers the adapter's grammar and queries: whatever changes a result changes it.
    pub version: Text,
    pub kinds: Vec<FileKind>,
    /// What the adapter can report. Any other capability in a result makes the result fail.
    pub capabilities: Vec<CapabilityName>,
}

/// A kind of file an adapter claims, by name. An exact file name wins over an extension, and a
/// longer extension over a shorter one.
#[derive(Clone, Debug)]
pub struct FileKind {
    /// What [`SourceFile::kind`] says for a file of this kind.
    pub id: String,
    /// With no leading dot, like `ts` or `d.ts`. ASCII case doesn't matter.
    pub extensions: Vec<String>,
    /// Whole file names, like `package.json`.
    pub filenames: Vec<String>,
}

/// The capabilities an adapter reports. The engine reports the others itself.
#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
pub enum CapabilityName {
    Syntax,
    Semantics,
    Framework,
}

/// One file to extract from.
pub struct SourceFile<'a> {
    /// The [`FileKind::id`] that claimed the file.
    pub kind: &'a str,
    pub text: &'a str,
}

impl<'a> SourceFile<'a> {
    /// The text a span covers, or nothing for a span that is outside the file, ends before it
    /// starts or cuts a character. The engine refuses a result with such a span.
    pub fn slice(&self, span: &ByteSpan) -> Option<&'a str> {
        let start = usize::try_from(span.start).ok()?;
        let end = usize::try_from(span.end).ok()?;
        self.text.get(start..end)
    }
}

/// What an adapter found in one file.
#[derive(Clone, Debug, Default)]
pub struct Extraction {
    pub facts: FileFacts,
    pub diagnostics: Vec<Diagnostic>,
    pub coverage: Vec<CapabilityReport>,
}

/// The facts of one file.
#[derive(Clone, Debug, Default)]
pub struct FileFacts {
    pub declarations: Vec<Declaration>,
    pub references: Vec<Reference>,
    /// What is written in each call, in the order of the references, for the crates that know a
    /// framework. Nothing for an adapter that doesn't read it, so no framework is looked for.
    pub calls: Option<Vec<Call>>,
    /// The names the file writes in a way that isn't a call, like `fetch` in `const send = fetch`. So
    /// what such a name calls later may be missing from `calls`. Nothing for an adapter that doesn't
    /// read them.
    pub mentions: Option<Names>,
    /// Whatever the same adapter's `resolve` needs beside the references, like the aliases of a
    /// `tsconfig.json`. The engine never reads or prints it.
    pub private: String,
}

/// A set of names, in one text so that a file with many takes little to keep.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Names(String);

impl Names {
    pub fn contains(&self, name: &str) -> bool {
        self.0.lines().any(|it| it == name)
    }
}

impl<'n> Extend<&'n str> for Names {
    /// No name has a line break, so one in each line keeps them apart.
    fn extend<I: IntoIterator<Item = &'n str>>(&mut self, names: I) {
        for name in names {
            self.0.push_str(name);
            self.0.push('\n');
        }
    }
}

/// A call as the file writes it. It says what is there, and nothing of what it means.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Call {
    /// Its position in the [`FileFacts::references`], which holds the called name.
    pub reference: usize,
    /// What it's called on, like `app` in `app.post(…)`. Nothing for a call of a plain name.
    pub receiver: Option<Value>,
    pub arguments: Vec<Argument>,
    /// Whether `arguments` has them all. A spread one, like `**options`, can hold any other.
    pub is_whole: bool,
    /// The name its result is given to.
    pub bound_to: Option<String>,
    /// Whether it decorates what follows it. A Python call whose result is called right away does the
    /// same, like `app.post(…)(cancel)`.
    pub decorates: bool,
    /// Whether the file gives the called name its meaning, by an import or a declaration. A plain
    /// name that it doesn't is a global one.
    pub is_bound: bool,
}

/// An argument of a call, with the name it's given by, if any.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Argument {
    pub name: Option<String>,
    pub value: Value,
}

/// A value as it's written. What a list or a record holds is read one level deep.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Value {
    /// A text, with a gap for each value that is put into it. One with an escape is `Unknown`.
    Text(Vec<Piece>),
    List(Vec<Value>),
    /// A plain name, like `jobs`.
    Name(String),
    /// What a call calls, like `StaticFiles` in `StaticFiles(…)`.
    Called(String),
    Fields {
        fields: Vec<(String, Value)>,
        /// False with a spread, or with a key that isn't written out.
        is_whole: bool,
    },
    Unknown,
}

/// A part of a text.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Piece {
    Written(String),
    /// A value that is only known at run time.
    Unknown,
}

/// Every file of one side, in the order the request sent them.
pub struct ProjectIndex<'a> {
    pub side: Side,
    pub files: &'a [ProjectFile<'a>],
}

/// One file of a side.
pub struct ProjectFile<'a> {
    pub id: &'a Id,
    pub path: &'a str,
    /// What this adapter's `extract` gave, or nothing for a file it didn't read or failed on.
    pub facts: Option<&'a FileFacts>,
}

/// What an adapter linked on one side.
#[derive(Clone, Debug, Default)]
pub struct Resolution {
    pub edges: Vec<ResolvedEdge>,
    /// A span has to be the span of one of that file's references. A project root takes none.
    pub diagnostics: Vec<(Place, Diagnostic)>,
    /// The engine leaves out a report for a file the adapter has no facts for, and says itself
    /// why nothing read that file.
    pub coverage: Vec<(Place, CapabilityReport)>,
}

/// A reference, linked.
#[derive(Clone, Debug)]
pub struct ResolvedEdge {
    /// The file the reference is in.
    pub source: Id,
    /// The reference's position in the [`FileFacts::references`] of that file.
    pub reference: usize,
    pub kind: DependencyEdgeKind,
    pub target: ResolvedTarget,
}

/// Where a reference leads.
#[derive(Clone, Debug)]
pub enum ResolvedTarget {
    /// To this file, for certain.
    File(Id),
    /// Perhaps to this file. A reviewer sees it as a guess.
    Candidate(Id),
    /// Nowhere the request holds.
    Unresolved,
}

/// What a resolved diagnostic or report is about.
#[derive(Clone, Debug)]
pub enum Place {
    File(Id),
    /// A project root, by its path. A diagnostic for one names the root in its message, since the
    /// engine's message has no field for it.
    Root(String),
}

/// Something an adapter wants a reviewer to know.
#[derive(Clone, Debug)]
pub struct Diagnostic {
    pub severity: AnalyzerMessageSeverity,
    pub message: Text,
    pub span: Option<ByteSpan>,
}

/// How far one capability got.
#[derive(Clone, Debug)]
pub struct CapabilityReport {
    pub capability: CapabilityName,
    pub status: Capability,
}

/// Why an adapter couldn't give a result. Its message reaches the reviewer as a diagnostic.
#[derive(Clone, Debug)]
pub struct AdapterError {
    pub message: String,
}

impl fmt::Display for AdapterError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for AdapterError {}
