// Generated from packages/contracts/schemas by tests/generated.rs. Change a schema, then run
// `pnpm run generate`.

pub const SCHEMA_VERSION: &str = "6.3.0";

pub const PROTOCOL_VERSION: u32 = 1;

///One line of the newline-delimited exchange between the runner and the engine. A line is at most 1 MiB (1048576 bytes), and all the lines of a request at most 512 MiB (536870912 bytes), without those of its indexes.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "type")]
pub enum AnalyzerMessage {
    /**AnalyzeMessage

Opens a request. Its indexes follow if it has any, then its files, then `end`.*/
    #[serde(rename = "analyze")]
    Analyze {
        base: ObjectId,
        head: ObjectId,
        #[serde(rename = "protocolVersion")]
        protocol_version: ::std::num::NonZeroU32,
        #[serde(rename = "requestId")]
        request_id: Id,
    },
    /**IndexMessage

A SCIP index of the code of one side. The engine uses it only when it's shown to match that side.*/
    #[serde(rename = "index")]
    Index {
        ///The commit the index was made from, or null when nothing says so.
        #[serde(deserialize_with = "::std::option::Option::deserialize")]
        commit: ::std::option::Option<ObjectId>,
        content: IndexContent,
        ///The name of the index's file, without its folder.
        name: Text,
        #[serde(rename = "requestId")]
        request_id: Id,
    },
    /**ChunkMessage

One chunk of the `data` index announced just before it.*/
    #[serde(rename = "chunk")]
    Chunk {
        ///At most 128 KiB (131072 bytes) of the index, as base64 with its padding. Empty for an empty index.
        data: ::std::string::String,
        ///The chunk's place in its index, from 0.
        index: u32,
        last: bool,
        #[serde(rename = "requestId")]
        request_id: Id,
    },
    /**FileMessage

One file on one side: `old` is the base and `new` is the head. A request has at most 200000, both sides together.*/
    #[serde(rename = "file")]
    File {
        blob: ObjectId,
        ///What the request carries of the file. Only `text` has `source` messages after it. A file whose text is over 10 MiB (10485760 bytes) is sent as `truncated`.
        content: AnalyzerMessageContent,
        #[serde(rename = "fileId")]
        file_id: Id,
        path: Text,
        #[serde(rename = "requestId")]
        request_id: Id,
        side: Side,
    },
    /**SourceMessage

One chunk of the `text` file announced just before it.*/
    #[serde(rename = "source")]
    Source {
        ///At most 128 KiB (131072 bytes) of the text as UTF-8, split between characters. Empty for an empty file.
        data: ::std::string::String,
        #[serde(rename = "fileId")]
        file_id: Id,
        ///The chunk's place in its file, from 0.
        index: u32,
        last: bool,
        #[serde(rename = "requestId")]
        request_id: Id,
        side: Side,
    },
    /**EndMessage

Closes a request, so the engine can tell a whole one from a cut one.*/
    #[serde(rename = "end")]
    End {
        ///How many `file` messages came before it.
        files: u32,
        #[serde(rename = "requestId")]
        request_id: Id,
    },
    ///CancelMessage
    #[serde(rename = "cancel")]
    Cancel { #[serde(rename = "requestId")] request_id: Id },
    /**FactsMessage

What one adapter found in one file.*/
    #[serde(rename = "facts")]
    Facts {
        declarations: ::std::vec::Vec<Declaration>,
        edges: ::std::vec::Vec<SpannedEdge>,
        #[serde(rename = "fileId")]
        file_id: Id,
        ///Whether each link from this file that the other side has from the same producer, and this side lacks, is known to be gone. False when one may only have been left out here. A producer that never compares the sides leaves it out.
        #[serde(
            rename = "linksComplete",
            default,
            deserialize_with = "::json_serde::deserialize_some",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        links_complete: ::std::option::Option<bool>,
        producer: Producer,
        references: ::std::vec::Vec<Reference>,
        #[serde(rename = "requestId")]
        request_id: Id,
        side: Side,
    },
    ///DiagnosticMessage
    #[serde(rename = "diagnostic")]
    Diagnostic {
        #[serde(
            default,
            deserialize_with = "::json_serde::deserialize_some",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        file: ::std::option::Option<FileSide>,
        message: Text,
        #[serde(
            default,
            deserialize_with = "::json_serde::deserialize_some",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        producer: ::std::option::Option<Producer>,
        #[serde(rename = "requestId")]
        request_id: Id,
        severity: AnalyzerMessageSeverity,
        #[serde(
            default,
            deserialize_with = "::json_serde::deserialize_some",
            skip_serializing_if = "::std::option::Option::is_none"
        )]
        span: ::std::option::Option<ByteSpan>,
    },
    ///CoverageMessage
    #[serde(rename = "coverage")]
    Coverage {
        coverage: Coverage,
        #[serde(rename = "requestId")]
        request_id: Id,
        side: Side,
    },
    /**CompleteMessage

The last message of an answered request. A result counts only with it.*/
    #[serde(rename = "complete")]
    Complete {
        ///The engine first, then each adapter it ran with, then `http` when it linked a call to an API, and `scip` when it used an index.
        analyzers: ::std::vec::Vec<Producer>,
        #[serde(rename = "requestId")]
        request_id: Id,
    },
    ///FailedMessage
    #[serde(rename = "failed")]
    Failed { message: Text, #[serde(rename = "requestId")] request_id: Id },
}
///What the request carries of the file. Only `text` has `source` messages after it. A file whose text is over 10 MiB (10485760 bytes) is sent as `truncated`.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum AnalyzerMessageContent {
    #[serde(rename = "text")]
    Text,
    #[serde(rename = "binary")]
    Binary,
    #[serde(rename = "truncated")]
    Truncated,
    #[serde(rename = "inaccessible")]
    Inaccessible,
}
impl ::std::convert::TryFrom<&str> for AnalyzerMessageContent {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AnalyzerMessageContent {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AnalyzerMessageContent {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Text => f.write_str("text"),
            Self::Binary => f.write_str("binary"),
            Self::Truncated => f.write_str("truncated"),
            Self::Inaccessible => f.write_str("inaccessible"),
        }
    }
}
impl ::std::str::FromStr for AnalyzerMessageContent {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "text" => Ok(Self::Text),
            "binary" => Ok(Self::Binary),
            "truncated" => Ok(Self::Truncated),
            "inaccessible" => Ok(Self::Inaccessible),
            _ => Err("invalid value".into()),
        }
    }
}
///`AnalyzerMessageSeverity`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum AnalyzerMessageSeverity {
    #[serde(rename = "error")]
    Error,
    #[serde(rename = "warning")]
    Warning,
    #[serde(rename = "info")]
    Info,
}
impl ::std::convert::TryFrom<&str> for AnalyzerMessageSeverity {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AnalyzerMessageSeverity {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AnalyzerMessageSeverity {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Error => f.write_str("error"),
            Self::Warning => f.write_str("warning"),
            Self::Info => f.write_str("info"),
        }
    }
}
impl ::std::str::FromStr for AnalyzerMessageSeverity {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "error" => Ok(Self::Error),
            "warning" => Ok(Self::Warning),
            "info" => Ok(Self::Info),
            _ => Err("invalid value".into()),
        }
    }
}
///Where evidence, a comment or a stop attaches. A line range always carries its blob and its context digest.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Anchor {
    pub blob: ObjectId,
    #[serde(rename = "comparisonId")]
    pub comparison_id: Id,
    #[serde(rename = "fileId")]
    pub file_id: Id,
    pub state: AnchorState,
    pub target: AnchorTarget,
}
///`AnchorState`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum AnchorState {
    #[serde(rename = "current")]
    Current,
    #[serde(rename = "outdated")]
    Outdated,
    #[serde(rename = "obsolete")]
    Obsolete,
}
impl ::std::convert::TryFrom<&str> for AnchorState {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for AnchorState {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for AnchorState {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Current => f.write_str("current"),
            Self::Outdated => f.write_str("outdated"),
            Self::Obsolete => f.write_str("obsolete"),
        }
    }
}
impl ::std::str::FromStr for AnchorState {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "current" => Ok(Self::Current),
            "outdated" => Ok(Self::Outdated),
            "obsolete" => Ok(Self::Obsolete),
            _ => Err("invalid value".into()),
        }
    }
}
///`AnchorTarget`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "kind")]
pub enum AnchorTarget {
    ///FileTarget
    #[serde(rename = "file")]
    File,
    ///LinesTarget
    #[serde(rename = "lines")]
    Lines {
        #[serde(rename = "contextDigest")]
        context_digest: Digest,
        #[serde(rename = "endLine")]
        end_line: ::std::num::NonZeroU32,
        side: Side,
        #[serde(rename = "startLine")]
        start_line: ::std::num::NonZeroU32,
    },
}
///The body of every API error. An unknown and a forbidden resource both get not_found. refused is for a request that isn't allowed wherever it points, rate_limited for one that came too soon after others, and internal_error for an unexpected failure.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(untagged)]
pub enum ApiError {
    PlainApiError { code: PlainApiErrorCode, message: Text },
    UnavailableApiError {
        code: UnavailableApiErrorCode,
        message: Text,
        reason: UnavailableApiErrorReason,
    },
    IncompatibleSchemaVersionApiError {
        code: IncompatibleSchemaVersionApiErrorCode,
        found: ::std::string::String,
        message: Text,
        supported: ::std::string::String,
    },
}
///`BehaviorChange`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct BehaviorChange {
    pub anchors: ::std::vec::Vec<Anchor>,
    ///Null when the base has no authored text: Undocumented.
    #[serde(
        rename = "baseText",
        deserialize_with = "::std::option::Option::deserialize"
    )]
    pub base_text: ::std::option::Option<::std::string::String>,
    pub entity: BehaviorEntity,
    #[serde(rename = "evidenceIds")]
    pub evidence_ids: ::std::vec::Vec<Id>,
    pub id: Id,
    pub origin: BehaviorChangeOrigin,
    ///Null when the head removes the section.
    #[serde(
        rename = "proposedText",
        deserialize_with = "::std::option::Option::deserialize"
    )]
    pub proposed_text: ::std::option::Option<::std::string::String>,
    #[serde(rename = "sectionId")]
    pub section_id: Id,
    pub verification: BehaviorChangeVerification,
}
///`BehaviorChangeOrigin`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum BehaviorChangeOrigin {
    #[serde(rename = "authored")]
    Authored,
    #[serde(rename = "model")]
    Model,
}
impl ::std::convert::TryFrom<&str> for BehaviorChangeOrigin {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for BehaviorChangeOrigin {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for BehaviorChangeOrigin {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Authored => f.write_str("authored"),
            Self::Model => f.write_str("model"),
        }
    }
}
impl ::std::str::FromStr for BehaviorChangeOrigin {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "authored" => Ok(Self::Authored),
            "model" => Ok(Self::Model),
            _ => Err("invalid value".into()),
        }
    }
}
///`BehaviorChangeVerification`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum BehaviorChangeVerification {
    #[serde(rename = "verified")]
    Verified,
    #[serde(rename = "unverified")]
    Unverified,
    #[serde(rename = "failed")]
    Failed,
}
impl ::std::convert::TryFrom<&str> for BehaviorChangeVerification {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for BehaviorChangeVerification {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for BehaviorChangeVerification {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Verified => f.write_str("verified"),
            Self::Unverified => f.write_str("unverified"),
            Self::Failed => f.write_str("failed"),
        }
    }
}
impl ::std::str::FromStr for BehaviorChangeVerification {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "verified" => Ok(Self::Verified),
            "unverified" => Ok(Self::Unverified),
            "failed" => Ok(Self::Failed),
            _ => Err("invalid value".into()),
        }
    }
}
///`BehaviorEntity`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct BehaviorEntity {
    pub id: Id,
    pub kind: BehaviorEntityKind,
}
///`BehaviorEntityKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum BehaviorEntityKind {
    #[serde(rename = "system")]
    System,
    #[serde(rename = "subsystem")]
    Subsystem,
    #[serde(rename = "file")]
    File,
}
impl ::std::convert::TryFrom<&str> for BehaviorEntityKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for BehaviorEntityKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for BehaviorEntityKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::System => f.write_str("system"),
            Self::Subsystem => f.write_str("subsystem"),
            Self::File => f.write_str("file"),
        }
    }
}
impl ::std::str::FromStr for BehaviorEntityKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "system" => Ok(Self::System),
            "subsystem" => Ok(Self::Subsystem),
            "file" => Ok(Self::File),
            _ => Err("invalid value".into()),
        }
    }
}
///A byte range in the original blob.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ByteSpan {
    pub end: u32,
    pub start: u32,
}
///`Capabilities`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Capabilities {
    pub framework: Capability,
    pub repository: Capability,
    pub semantics: Capability,
    pub syntax: Capability,
    pub verification: Capability,
}
///`Capability`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "status", content = "reason")]
pub enum Capability {
    ///AvailableCapability
    #[serde(rename = "available")]
    Available,
    ///PartialCapability
    #[serde(rename = "partial")]
    Partial(Text),
    ///UnavailableCapability
    #[serde(rename = "unavailable")]
    Unavailable(Text),
}
///How many lines the change adds and removes. Left out when the text isn't there to count.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ChangedLines {
    pub added: u32,
    pub removed: u32,
}
///One check that ran on a revision, or still does.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct CheckRun {
    ///Null until it finishes.
    #[serde(
        rename = "completedAt",
        deserialize_with = "::std::option::Option::deserialize"
    )]
    pub completed_at: ::std::option::Option<Timestamp>,
    ///The findings it supports.
    #[serde(rename = "evidenceIds")]
    pub evidence_ids: ::std::vec::Vec<Id>,
    pub id: Id,
    pub name: Text,
    pub output: ::std::string::String,
    pub result: CheckRunResult,
    ///The revision it tested, which may not be the head.
    pub revision: ObjectId,
}
///`CheckRunResult`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum CheckRunResult {
    #[serde(rename = "pending")]
    Pending,
    #[serde(rename = "passed")]
    Passed,
    #[serde(rename = "failed")]
    Failed,
    #[serde(rename = "warning")]
    Warning,
    #[serde(rename = "cancelled")]
    Cancelled,
    #[serde(rename = "skipped")]
    Skipped,
}
impl ::std::convert::TryFrom<&str> for CheckRunResult {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CheckRunResult {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for CheckRunResult {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Pending => f.write_str("pending"),
            Self::Passed => f.write_str("passed"),
            Self::Failed => f.write_str("failed"),
            Self::Warning => f.write_str("warning"),
            Self::Cancelled => f.write_str("cancelled"),
            Self::Skipped => f.write_str("skipped"),
        }
    }
}
impl ::std::str::FromStr for CheckRunResult {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "pending" => Ok(Self::Pending),
            "passed" => Ok(Self::Passed),
            "failed" => Ok(Self::Failed),
            "warning" => Ok(Self::Warning),
            "cancelled" => Ok(Self::Cancelled),
            "skipped" => Ok(Self::Skipped),
            _ => Err("invalid value".into()),
        }
    }
}
///The `codespace.json` at the root of a repository: its systems, their subsystems and the paths each one owns.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Codespace {
    pub systems: ::std::vec::Vec<CodespaceSystem>,
    ///The version of this format. 1 is the only one so far.
    pub version: ::std::num::NonZeroU32,
}
///No two systems share one, and no two subsystems do.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct CodespaceId(::std::string::String);
impl ::std::ops::Deref for CodespaceId {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<CodespaceId> for ::std::string::String {
    fn from(value: CodespaceId) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for CodespaceId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[A-Za-z0-9][A-Za-z0-9._-]*$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[A-Za-z0-9][A-Za-z0-9._-]*$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for CodespaceId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for CodespaceId {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for CodespaceId {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for CodespaceId {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`CodespaceSubsystem`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct CodespaceSubsystem {
    pub id: CodespaceId,
    pub name: Text,
    ///Files, and folders with everything under them, from the root of the repository. A slash at the end is optional, and there are no wildcards.
    pub paths: ::std::vec::Vec<Text>,
}
///`CodespaceSystem`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct CodespaceSystem {
    pub id: CodespaceId,
    pub name: Text,
    pub subsystems: ::std::vec::Vec<CodespaceSubsystem>,
}
///One commit of a pull request. Its files are the snapshot manifest of its own comparison.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Commit {
    pub author: Text,
    #[serde(rename = "committedAt")]
    pub committed_at: Timestamp,
    ///The comparison from the commit's parent to the commit.
    #[serde(rename = "comparisonId")]
    pub comparison_id: Id,
    ///The commit's object ID.
    pub id: ObjectId,
    pub title: ::std::string::String,
}
///The pinned pair of revisions a review reads.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Comparison {
    pub base: ObjectId,
    #[serde(rename = "configurationVersion")]
    pub configuration_version: Text,
    #[serde(rename = "engineVersion")]
    pub engine_version: Text,
    pub head: ObjectId,
    pub id: Id,
    ///How the base was chosen.
    pub method: ComparisonMethod,
    pub permissions: ComparisonPermissions,
    #[serde(rename = "repositoryId")]
    pub repository_id: Id,
    #[serde(rename = "schemaVersion")]
    pub schema_version: SchemaVersion,
    #[serde(rename = "targetTip")]
    pub target_tip: ObjectId,
}
///How the base was chosen.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ComparisonMethod {
    #[serde(rename = "merge-base")]
    MergeBase,
    #[serde(rename = "provider")]
    Provider,
    #[serde(rename = "explicit")]
    Explicit,
}
impl ::std::convert::TryFrom<&str> for ComparisonMethod {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ComparisonMethod {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ComparisonMethod {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::MergeBase => f.write_str("merge-base"),
            Self::Provider => f.write_str("provider"),
            Self::Explicit => f.write_str("explicit"),
        }
    }
}
impl ::std::str::FromStr for ComparisonMethod {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "merge-base" => Ok(Self::MergeBase),
            "provider" => Ok(Self::Provider),
            "explicit" => Ok(Self::Explicit),
            _ => Err("invalid value".into()),
        }
    }
}
///What the viewer may read of each revision.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ComparisonPermissions {
    pub base: RevisionPermission,
    pub head: RevisionPermission,
}
///What analysis reached, for one file or one project root.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Coverage {
    pub capabilities: Capabilities,
    pub scope: CoverageScope,
}
///`CoverageScope`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "kind")]
pub enum CoverageScope {
    ///FileScope
    #[serde(rename = "file")]
    File { #[serde(rename = "fileId")] file_id: Id },
    ///RootScope
    #[serde(rename = "root")]
    Root { path: ::std::string::String },
}
///A name a file declares.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Declaration {
    pub kind: DeclarationKind,
    pub name: Text,
    pub span: ByteSpan,
}
///`DeclarationKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum DeclarationKind {
    #[serde(rename = "function")]
    Function,
    #[serde(rename = "class")]
    Class,
    #[serde(rename = "type")]
    Type,
    #[serde(rename = "value")]
    Value,
    #[serde(rename = "module")]
    Module,
}
impl ::std::convert::TryFrom<&str> for DeclarationKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for DeclarationKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for DeclarationKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Function => f.write_str("function"),
            Self::Class => f.write_str("class"),
            Self::Type => f.write_str("type"),
            Self::Value => f.write_str("value"),
            Self::Module => f.write_str("module"),
        }
    }
}
impl ::std::str::FromStr for DeclarationKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "function" => Ok(Self::Function),
            "class" => Ok(Self::Class),
            "type" => Ok(Self::Type),
            "value" => Ok(Self::Value),
            "module" => Ok(Self::Module),
            _ => Err("invalid value".into()),
        }
    }
}
///One directed relationship from a file, kept apart from any review path's narrative steps.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct DependencyEdge {
    ///The places in the source file, then those in each file the relationship goes through.
    pub anchors: ::std::vec::Vec<Anchor>,
    pub id: Id,
    pub kind: DependencyEdgeKind,
    ///The edge's status on the base, only where it differs from `status`, which is then the head's.
    #[serde(
        rename = "oldStatus",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub old_status: ::std::option::Option<DependencyEdgeStatus>,
    pub producer: Producer,
    #[serde(rename = "sourceFileId")]
    pub source_file_id: Id,
    pub status: DependencyEdgeStatus,
    pub target: DependencyEdgeTarget,
}
///`DependencyEdgeKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum DependencyEdgeKind {
    #[serde(rename = "imports")]
    Imports,
    #[serde(rename = "calls")]
    Calls,
    #[serde(rename = "implements")]
    Implements,
    #[serde(rename = "extends")]
    Extends,
    #[serde(rename = "publishes")]
    Publishes,
    #[serde(rename = "subscribes")]
    Subscribes,
    #[serde(rename = "http")]
    Http,
    #[serde(rename = "grpc")]
    Grpc,
    #[serde(rename = "reads")]
    Reads,
    #[serde(rename = "writes")]
    Writes,
    #[serde(rename = "configures")]
    Configures,
}
impl ::std::convert::TryFrom<&str> for DependencyEdgeKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for DependencyEdgeKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for DependencyEdgeKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Imports => f.write_str("imports"),
            Self::Calls => f.write_str("calls"),
            Self::Implements => f.write_str("implements"),
            Self::Extends => f.write_str("extends"),
            Self::Publishes => f.write_str("publishes"),
            Self::Subscribes => f.write_str("subscribes"),
            Self::Http => f.write_str("http"),
            Self::Grpc => f.write_str("grpc"),
            Self::Reads => f.write_str("reads"),
            Self::Writes => f.write_str("writes"),
            Self::Configures => f.write_str("configures"),
        }
    }
}
impl ::std::str::FromStr for DependencyEdgeKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "imports" => Ok(Self::Imports),
            "calls" => Ok(Self::Calls),
            "implements" => Ok(Self::Implements),
            "extends" => Ok(Self::Extends),
            "publishes" => Ok(Self::Publishes),
            "subscribes" => Ok(Self::Subscribes),
            "http" => Ok(Self::Http),
            "grpc" => Ok(Self::Grpc),
            "reads" => Ok(Self::Reads),
            "writes" => Ok(Self::Writes),
            "configures" => Ok(Self::Configures),
            _ => Err("invalid value".into()),
        }
    }
}
///`DependencyEdgeStatus`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum DependencyEdgeStatus {
    #[serde(rename = "resolved")]
    Resolved,
    #[serde(rename = "unresolved")]
    Unresolved,
    #[serde(rename = "candidate")]
    Candidate,
}
impl ::std::convert::TryFrom<&str> for DependencyEdgeStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for DependencyEdgeStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for DependencyEdgeStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Resolved => f.write_str("resolved"),
            Self::Unresolved => f.write_str("unresolved"),
            Self::Candidate => f.write_str("candidate"),
        }
    }
}
impl ::std::str::FromStr for DependencyEdgeStatus {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "resolved" => Ok(Self::Resolved),
            "unresolved" => Ok(Self::Unresolved),
            "candidate" => Ok(Self::Candidate),
            _ => Err("invalid value".into()),
        }
    }
}
///`DependencyEdgeTarget`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "kind")]
pub enum DependencyEdgeTarget {
    ///FileEdgeTarget
    #[serde(rename = "file")]
    File { #[serde(rename = "fileId")] file_id: Id },
    ///UnresolvedEdgeTarget
    #[serde(rename = "unresolved")]
    Unresolved { reference: Text },
}
///`Digest`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Digest(::std::string::String);
impl ::std::ops::Deref for Digest {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Digest> for ::std::string::String {
    fn from(value: Digest) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Digest {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^sha256:[0-9a-f]{64}$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^sha256:[0-9a-f]{64}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Digest {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Digest {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Digest {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Digest {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///A check's result, a rule violation or a hypothesis, attached to a revision.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Evidence {
    pub anchors: ::std::vec::Vec<Anchor>,
    pub id: Id,
    pub kind: EvidenceKind,
    #[serde(rename = "recordedAt")]
    pub recorded_at: Timestamp,
    pub revision: ObjectId,
    pub source: EvidenceSource,
    pub summary: ::std::string::String,
}
///`EvidenceKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum EvidenceKind {
    #[serde(rename = "check")]
    Check,
    #[serde(rename = "rule")]
    Rule,
    #[serde(rename = "hypothesis")]
    Hypothesis,
}
impl ::std::convert::TryFrom<&str> for EvidenceKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for EvidenceKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for EvidenceKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Check => f.write_str("check"),
            Self::Rule => f.write_str("rule"),
            Self::Hypothesis => f.write_str("hypothesis"),
        }
    }
}
impl ::std::str::FromStr for EvidenceKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "check" => Ok(Self::Check),
            "rule" => Ok(Self::Rule),
            "hypothesis" => Ok(Self::Hypothesis),
            _ => Err("invalid value".into()),
        }
    }
}
///`EvidenceSource`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum EvidenceSource {
    #[serde(rename = "personal-runner")]
    PersonalRunner,
    #[serde(rename = "dedicated-runner")]
    DedicatedRunner,
    #[serde(rename = "managed-job")]
    ManagedJob,
    #[serde(rename = "independent-check")]
    IndependentCheck,
}
impl ::std::convert::TryFrom<&str> for EvidenceSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for EvidenceSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for EvidenceSource {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::PersonalRunner => f.write_str("personal-runner"),
            Self::DedicatedRunner => f.write_str("dedicated-runner"),
            Self::ManagedJob => f.write_str("managed-job"),
            Self::IndependentCheck => f.write_str("independent-check"),
        }
    }
}
impl ::std::str::FromStr for EvidenceSource {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "personal-runner" => Ok(Self::PersonalRunner),
            "dedicated-runner" => Ok(Self::DedicatedRunner),
            "managed-job" => Ok(Self::ManagedJob),
            "independent-check" => Ok(Self::IndependentCheck),
            _ => Err("invalid value".into()),
        }
    }
}
///One changed file. A side the change has no value for is null.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct FileChange {
    #[serde(
        rename = "changedLines",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub changed_lines: ::std::option::Option<ChangedLines>,
    pub coverage: FileChangeCoverage,
    #[serde(rename = "fileId")]
    pub file_id: Id,
    #[serde(rename = "newBlob", deserialize_with = "::std::option::Option::deserialize")]
    pub new_blob: ::std::option::Option<ObjectId>,
    #[serde(rename = "newMode", deserialize_with = "::std::option::Option::deserialize")]
    pub new_mode: ::std::option::Option<FileMode>,
    #[serde(rename = "newPath", deserialize_with = "::std::option::Option::deserialize")]
    pub new_path: ::std::option::Option<::std::string::String>,
    #[serde(rename = "oldBlob", deserialize_with = "::std::option::Option::deserialize")]
    pub old_blob: ::std::option::Option<ObjectId>,
    #[serde(rename = "oldMode", deserialize_with = "::std::option::Option::deserialize")]
    pub old_mode: ::std::option::Option<FileMode>,
    #[serde(rename = "oldPath", deserialize_with = "::std::option::Option::deserialize")]
    pub old_path: ::std::option::Option<::std::string::String>,
    ///Subsystem IDs: none for an unmapped file, two or more for ambiguous ownership.
    #[serde(rename = "ownerIds")]
    pub owner_ids: ::std::vec::Vec<Id>,
    ///Whether the patch text is all there, so missing text never reads as an empty diff.
    pub patch: FileChangePatch,
    #[serde(rename = "patchDigest")]
    pub patch_digest: Digest,
    pub status: FileChangeStatus,
}
///`FileChangeCoverage`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum FileChangeCoverage {
    #[serde(rename = "complete")]
    Complete,
    #[serde(rename = "partial")]
    Partial,
}
impl ::std::convert::TryFrom<&str> for FileChangeCoverage {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for FileChangeCoverage {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for FileChangeCoverage {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Complete => f.write_str("complete"),
            Self::Partial => f.write_str("partial"),
        }
    }
}
impl ::std::str::FromStr for FileChangeCoverage {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "complete" => Ok(Self::Complete),
            "partial" => Ok(Self::Partial),
            _ => Err("invalid value".into()),
        }
    }
}
///Whether the patch text is all there, so missing text never reads as an empty diff.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum FileChangePatch {
    #[serde(rename = "complete")]
    Complete,
    #[serde(rename = "truncated")]
    Truncated,
    #[serde(rename = "binary")]
    Binary,
    #[serde(rename = "inaccessible")]
    Inaccessible,
}
impl ::std::convert::TryFrom<&str> for FileChangePatch {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for FileChangePatch {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for FileChangePatch {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Complete => f.write_str("complete"),
            Self::Truncated => f.write_str("truncated"),
            Self::Binary => f.write_str("binary"),
            Self::Inaccessible => f.write_str("inaccessible"),
        }
    }
}
impl ::std::str::FromStr for FileChangePatch {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "complete" => Ok(Self::Complete),
            "truncated" => Ok(Self::Truncated),
            "binary" => Ok(Self::Binary),
            "inaccessible" => Ok(Self::Inaccessible),
            _ => Err("invalid value".into()),
        }
    }
}
///`FileChangeStatus`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum FileChangeStatus {
    #[serde(rename = "added")]
    Added,
    #[serde(rename = "removed")]
    Removed,
    #[serde(rename = "modified")]
    Modified,
    #[serde(rename = "renamed")]
    Renamed,
}
impl ::std::convert::TryFrom<&str> for FileChangeStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for FileChangeStatus {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for FileChangeStatus {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Added => f.write_str("added"),
            Self::Removed => f.write_str("removed"),
            Self::Modified => f.write_str("modified"),
            Self::Renamed => f.write_str("renamed"),
        }
    }
}
impl ::std::str::FromStr for FileChangeStatus {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "added" => Ok(Self::Added),
            "removed" => Ok(Self::Removed),
            "modified" => Ok(Self::Modified),
            "renamed" => Ok(Self::Renamed),
            _ => Err("invalid value".into()),
        }
    }
}
///A Git file mode, like 100644.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct FileMode(::std::string::String);
impl ::std::ops::Deref for FileMode {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<FileMode> for ::std::string::String {
    fn from(value: FileMode) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for FileMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[0-7]{6}$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[0-7]{6}$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for FileMode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for FileMode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for FileMode {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for FileMode {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///One changed file's diff, computed from the exact text of its two blobs, or the reason there is none.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct FilePatch {
    #[serde(rename = "comparisonId")]
    pub comparison_id: Id,
    pub content: FilePatchContent,
    #[serde(rename = "fileId")]
    pub file_id: Id,
    #[serde(rename = "patchDigest")]
    pub patch_digest: Digest,
}
///`FilePatchContent`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "kind")]
pub enum FilePatchContent {
    ///HunksContent
    #[serde(rename = "hunks")]
    Hunks {
        ///Empty when both sides have the same text, so only the path or the mode changed.
        hunks: ::std::vec::Vec<PatchHunk>,
    },
    ///UnavailableContent
    #[serde(rename = "unavailable")]
    Unavailable { reason: UnavailableContentReason },
}
///A file on one side of the comparison.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct FileSide {
    #[serde(rename = "fileId")]
    pub file_id: Id,
    pub side: Side,
}
///A byte range in a file of the same side.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct FileSpan {
    #[serde(rename = "fileId")]
    pub file_id: Id,
    pub span: ByteSpan,
}
///`Id`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Id(::std::string::String);
impl ::std::ops::Deref for Id {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Id> for ::std::string::String {
    fn from(value: Id) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Id {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Id {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Id {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Id {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Id {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`IncompatibleSchemaVersionApiErrorCode`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum IncompatibleSchemaVersionApiErrorCode {
    #[serde(rename = "incompatible_schema_version")]
    IncompatibleSchemaVersion,
}
impl ::std::convert::TryFrom<&str> for IncompatibleSchemaVersionApiErrorCode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String>
for IncompatibleSchemaVersionApiErrorCode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for IncompatibleSchemaVersionApiErrorCode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::IncompatibleSchemaVersion => f.write_str("incompatible_schema_version"),
        }
    }
}
impl ::std::str::FromStr for IncompatibleSchemaVersionApiErrorCode {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "incompatible_schema_version" => Ok(Self::IncompatibleSchemaVersion),
            _ => Err("invalid value".into()),
        }
    }
}
///What the request carries of an index. Only `data` has `chunk` messages after it. An index that takes the request's indexes over 128 MiB (134217728 bytes) together is sent as `truncated`.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum IndexContent {
    #[serde(rename = "data")]
    Data,
    #[serde(rename = "truncated")]
    Truncated,
}
impl ::std::convert::TryFrom<&str> for IndexContent {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for IndexContent {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for IndexContent {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Data => f.write_str("data"),
            Self::Truncated => f.write_str("truncated"),
        }
    }
}
impl ::std::str::FromStr for IndexContent {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "data" => Ok(Self::Data),
            "truncated" => Ok(Self::Truncated),
            _ => Err("invalid value".into()),
        }
    }
}
///A line in parts, without its line break. A blank line has none.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Default,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(transparent)]
pub struct LineForm(pub ::std::vec::Vec<LinePart>);
impl ::std::ops::Deref for LineForm {
    type Target = ::std::vec::Vec<LinePart>;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<LineForm> for ::std::vec::Vec<LinePart> {
    fn from(value: LineForm) -> Self {
        value.0
    }
}
impl ::std::convert::From<::std::vec::Vec<LinePart>> for LineForm {
    fn from(value: ::std::vec::Vec<LinePart>) -> Self {
        Self(value)
    }
}
///A piece of a line: a fixed text, or a place whose text varies.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum LinePart {
    #[serde(rename = "text")]
    Text(::std::string::String),
    #[serde(rename = "value")]
    Value(u32),
}
impl ::std::convert::From<u32> for LinePart {
    fn from(value: u32) -> Self {
        Self::Value(value)
    }
}
///`ObjectId`
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct ObjectId(::std::string::String);
impl ::std::ops::Deref for ObjectId {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<ObjectId> for ::std::string::String {
    fn from(value: ObjectId) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for ObjectId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[0-9a-f]{40}([0-9a-f]{24})?$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[0-9a-f]{40}([0-9a-f]{24})?$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ObjectId {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for ObjectId {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for ObjectId {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for ObjectId {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`OwnershipSource`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct OwnershipSource {
    ///Why the revision's `codespace.json` couldn't be used, in one sentence.
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub problem: ::std::option::Option<Text>,
    ///`directories` means the owners are inferred from the folders, since `codespace.json` gave none.
    pub source: OwnershipSourceSource,
}
///`directories` means the owners are inferred from the folders, since `codespace.json` gave none.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum OwnershipSourceSource {
    #[serde(rename = "codespace")]
    Codespace,
    #[serde(rename = "directories")]
    Directories,
}
impl ::std::convert::TryFrom<&str> for OwnershipSourceSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for OwnershipSourceSource {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for OwnershipSourceSource {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Codespace => f.write_str("codespace"),
            Self::Directories => f.write_str("directories"),
        }
    }
}
impl ::std::str::FromStr for OwnershipSourceSource {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "codespace" => Ok(Self::Codespace),
            "directories" => Ok(Self::Directories),
            _ => Err("invalid value".into()),
        }
    }
}
///Changed lines that are near each other, with the unchanged lines around them.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct PatchHunk {
    pub lines: ::std::vec::Vec<PatchLine>,
    ///The number of the hunk's first line on the new side, or 1 when that side has no text.
    #[serde(rename = "newStart")]
    pub new_start: ::std::num::NonZeroU32,
    ///The number of the hunk's first line on the old side, or 1 when that side has no text.
    #[serde(rename = "oldStart")]
    pub old_start: ::std::num::NonZeroU32,
}
///`PatchLine`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct PatchLine {
    pub kind: PatchLineKind,
    ///The line with its `\n`, which a file's last line may lack.
    pub text: Text,
}
///`PatchLineKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum PatchLineKind {
    #[serde(rename = "context")]
    Context,
    #[serde(rename = "added")]
    Added,
    #[serde(rename = "removed")]
    Removed,
}
impl ::std::convert::TryFrom<&str> for PatchLineKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PatchLineKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for PatchLineKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Context => f.write_str("context"),
            Self::Added => f.write_str("added"),
            Self::Removed => f.write_str("removed"),
        }
    }
}
impl ::std::str::FromStr for PatchLineKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "context" => Ok(Self::Context),
            "added" => Ok(Self::Added),
            "removed" => Ok(Self::Removed),
            _ => Err("invalid value".into()),
        }
    }
}
///`Pattern`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Pattern {
    ///The file IDs the rule was tried on. With manifestDigest, the immutable candidate manifest.
    pub candidates: ::std::vec::Vec<Id>,
    #[serde(rename = "comparisonId")]
    pub comparison_id: Id,
    ///Candidates that stay out of the group.
    pub exceptions: ::std::vec::Vec<PatternException>,
    pub id: Id,
    #[serde(rename = "manifestDigest")]
    pub manifest_digest: Digest,
    pub matches: ::std::vec::Vec<PatternMatch>,
    #[serde(rename = "ruleId")]
    pub rule_id: Id,
    #[serde(rename = "ruleVersion")]
    pub rule_version: Text,
    ///Left out when the rule has no such form, or when the text may not be shown.
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub transformation: ::std::option::Option<PatternTransformation>,
}
///`PatternException`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct PatternException {
    #[serde(rename = "fileId")]
    pub file_id: Id,
    pub reason: Text,
}
///`PatternMatch`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct PatternMatch {
    #[serde(rename = "fileId")]
    pub file_id: Id,
    ///How many times the rule applies in the file.
    pub occurrences: ::std::num::NonZeroU32,
}
///How the search for repeated edits ended. Only a complete one finds any, and a manifest without it doesn't say.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum PatternSearch {
    #[serde(rename = "complete")]
    Complete,
    #[serde(rename = "too-large")]
    TooLarge,
    #[serde(rename = "out-of-time")]
    OutOfTime,
    #[serde(rename = "failed")]
    Failed,
}
impl ::std::convert::TryFrom<&str> for PatternSearch {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PatternSearch {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for PatternSearch {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Complete => f.write_str("complete"),
            Self::TooLarge => f.write_str("too-large"),
            Self::OutOfTime => f.write_str("out-of-time"),
            Self::Failed => f.write_str("failed"),
        }
    }
}
impl ::std::str::FromStr for PatternSearch {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "complete" => Ok(Self::Complete),
            "too-large" => Ok(Self::TooLarge),
            "out-of-time" => Ok(Self::OutOfTime),
            "failed" => Ok(Self::Failed),
            _ => Err("invalid value".into()),
        }
    }
}
///The edit a rule makes, as it was read from the comparison. It quotes the files' text.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "kind")]
pub enum PatternTransformation {
    /**ReplaceTextTransformation

Every whole occurrence of one text in a line becomes another.*/
    #[serde(rename = "replace-text")]
    ReplaceText {
        from: Text,
        ///Empty when the edit deletes the text.
        to: ::std::string::String,
    },
    /**InsertLinesTransformation

The same lines go in after each line of one form.*/
    #[serde(rename = "insert-lines")]
    InsertLines {
        ///The form of the line that the new ones go after.
        after: LineForm,
        ///The new lines, in order.
        lines: ::std::vec::Vec<LineForm>,
    },
}
///`PlainApiErrorCode`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum PlainApiErrorCode {
    #[serde(rename = "invalid_request")]
    InvalidRequest,
    #[serde(rename = "unauthenticated")]
    Unauthenticated,
    #[serde(rename = "not_found")]
    NotFound,
    #[serde(rename = "conflict")]
    Conflict,
    #[serde(rename = "cursor_expired")]
    CursorExpired,
    #[serde(rename = "refused")]
    Refused,
    #[serde(rename = "rate_limited")]
    RateLimited,
    #[serde(rename = "internal_error")]
    InternalError,
}
impl ::std::convert::TryFrom<&str> for PlainApiErrorCode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PlainApiErrorCode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for PlainApiErrorCode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::InvalidRequest => f.write_str("invalid_request"),
            Self::Unauthenticated => f.write_str("unauthenticated"),
            Self::NotFound => f.write_str("not_found"),
            Self::Conflict => f.write_str("conflict"),
            Self::CursorExpired => f.write_str("cursor_expired"),
            Self::Refused => f.write_str("refused"),
            Self::RateLimited => f.write_str("rate_limited"),
            Self::InternalError => f.write_str("internal_error"),
        }
    }
}
impl ::std::str::FromStr for PlainApiErrorCode {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "invalid_request" => Ok(Self::InvalidRequest),
            "unauthenticated" => Ok(Self::Unauthenticated),
            "not_found" => Ok(Self::NotFound),
            "conflict" => Ok(Self::Conflict),
            "cursor_expired" => Ok(Self::CursorExpired),
            "refused" => Ok(Self::Refused),
            "rate_limited" => Ok(Self::RateLimited),
            "internal_error" => Ok(Self::InternalError),
            _ => Err("invalid value".into()),
        }
    }
}
///The analyzer or adapter that produced a fact.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Producer {
    pub id: Id,
    pub version: Text,
}
///What the provider says of the pull request a review is on.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct PullRequest {
    pub author: Text,
    ///The provider's page of the commits. It becomes a link, so it is `https` only.
    #[serde(
        rename = "commitsUrl",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub commits_url: ::std::option::Option<PullRequestCommitsUrl>,
    pub id: Id,
    ///What the author says the change is for. Empty when they gave none.
    pub intent: ::std::string::String,
    pub number: ::std::num::NonZeroU32,
    #[serde(rename = "openedAt")]
    pub opened_at: Timestamp,
    pub title: Text,
}
///The provider's page of the commits. It becomes a link, so it is `https` only.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct PullRequestCommitsUrl(::std::string::String);
impl ::std::ops::Deref for PullRequestCommitsUrl {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<PullRequestCommitsUrl> for ::std::string::String {
    fn from(value: PullRequestCommitsUrl) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for PullRequestCommitsUrl {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^https://", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^https://\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for PullRequestCommitsUrl {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for PullRequestCommitsUrl {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for PullRequestCommitsUrl {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for PullRequestCommitsUrl {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///A name a file uses from elsewhere, as the file writes it.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Reference {
    pub kind: ReferenceKind,
    pub name: Text,
    pub span: ByteSpan,
}
///`ReferenceKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ReferenceKind {
    #[serde(rename = "import")]
    Import,
    #[serde(rename = "call")]
    Call,
}
impl ::std::convert::TryFrom<&str> for ReferenceKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ReferenceKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ReferenceKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Import => f.write_str("import"),
            Self::Call => f.write_str("call"),
        }
    }
}
impl ::std::str::FromStr for ReferenceKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "import" => Ok(Self::Import),
            "call" => Ok(Self::Call),
            _ => Err("invalid value".into()),
        }
    }
}
///One thing a reviewer did. It never holds the mark or the state that results.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
#[serde(tag = "kind")]
pub enum ReviewAction {
    ///MarkFileAction
    #[serde(rename = "mark-file")]
    MarkFile {
        ///What the reviewer saw of the file, as a review mark's `contextDigest` says it.
        #[serde(rename = "contextDigest")]
        context_digest: Digest,
        #[serde(rename = "fileId")]
        file_id: Id,
    },
    ///UnmarkFileAction
    #[serde(rename = "unmark-file")]
    UnmarkFile { #[serde(rename = "fileId")] file_id: Id },
    /**MarkGroupAction

Marks every file of a pattern's group that the reviewer hasn't marked. The event's operation ID is the ID of the batch.*/
    #[serde(rename = "mark-group")]
    MarkGroup {
        ///The pattern's `manifestDigest` as the reviewer was shown it. Another one is refused.
        #[serde(rename = "manifestDigest")]
        manifest_digest: Digest,
        #[serde(rename = "patternId")]
        pattern_id: Id,
    },
    /**UndoGroupAction

Takes off the marks that a batch made and that are still its own.*/
    #[serde(rename = "undo-group")]
    UndoGroup { #[serde(rename = "batchId")] batch_id: Id },
    ///AddCommentAction
    #[serde(rename = "add-comment")]
    AddComment {
        anchor: Anchor,
        body: Text,
        #[serde(rename = "commentId")]
        comment_id: Id,
    },
    ///RemoveCommentAction
    #[serde(rename = "remove-comment")]
    RemoveComment { #[serde(rename = "commentId")] comment_id: Id },
    /**RestoreCommentAction

Puts back a comment that was removed.*/
    #[serde(rename = "restore-comment")]
    RestoreComment { #[serde(rename = "commentId")] comment_id: Id },
    /**ResolveFindingAction

Says that the reviewer is done with a finding of the snapshot. It's their own status.*/
    #[serde(rename = "resolve-finding")]
    ResolveFinding { #[serde(rename = "evidenceId")] evidence_id: Id },
    /**ReopenFindingAction

Opens a finding again that the reviewer resolved.*/
    #[serde(rename = "reopen-finding")]
    ReopenFinding { #[serde(rename = "evidenceId")] evidence_id: Id },
    ///DecideAction
    #[serde(rename = "decide")]
    Decide { body: ::std::string::String, decision: ReviewActionDecision },
}
///`ReviewActionDecision`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ReviewActionDecision {
    #[serde(rename = "approve")]
    Approve,
    #[serde(rename = "comment")]
    Comment,
    #[serde(rename = "request-changes")]
    RequestChanges,
}
impl ::std::convert::TryFrom<&str> for ReviewActionDecision {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ReviewActionDecision {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ReviewActionDecision {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Approve => f.write_str("approve"),
            Self::Comment => f.write_str("comment"),
            Self::RequestChanges => f.write_str("request-changes"),
        }
    }
}
impl ::std::str::FromStr for ReviewActionDecision {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "approve" => Ok(Self::Approve),
            "comment" => Ok(Self::Comment),
            "request-changes" => Ok(Self::RequestChanges),
            _ => Err("invalid value".into()),
        }
    }
}
///One action on a review, with what the server set: its sequence, its actor, its review and comparison, and its time.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ReviewEvent {
    pub action: ReviewAction,
    #[serde(rename = "actorId")]
    pub actor_id: Id,
    pub at: Timestamp,
    #[serde(rename = "comparisonId")]
    pub comparison_id: Id,
    ///One ID for each thing a reviewer does. A retry repeats it.
    #[serde(rename = "operationId")]
    pub operation_id: Id,
    #[serde(rename = "reviewId")]
    pub review_id: Id,
    ///The event's place in its review, which only goes up. It's the cursor to read on from.
    pub sequence: ::std::num::NonZeroU32,
    ///The snapshot the reviewer had open.
    #[serde(rename = "snapshotId")]
    pub snapshot_id: Id,
}
///What a reviewer asks to add to a review. The server sets who asked and when.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ReviewEventRequest {
    pub action: ReviewAction,
    ///One ID for each thing a reviewer does. A retry repeats it.
    #[serde(rename = "operationId")]
    pub operation_id: Id,
    ///The snapshot the reviewer had open.
    #[serde(rename = "snapshotId")]
    pub snapshot_id: Id,
}
///`ReviewMark`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ReviewMark {
    #[serde(
        rename = "batchId",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub batch_id: ::std::option::Option<Id>,
    #[serde(rename = "comparisonId")]
    pub comparison_id: Id,
    #[serde(rename = "contextDigest")]
    pub context_digest: Digest,
    #[serde(rename = "fileId")]
    pub file_id: Id,
    ///Every event on the mark, oldest first, so undo and reconsideration read the events.
    pub history: ::std::vec::Vec<ReviewMarkEvent>,
    #[serde(rename = "operationId")]
    pub operation_id: Id,
    #[serde(rename = "patchDigest")]
    pub patch_digest: Digest,
    #[serde(rename = "reviewId")]
    pub review_id: Id,
    #[serde(rename = "reviewerId")]
    pub reviewer_id: Id,
}
///`ReviewMarkEvent`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ReviewMarkEvent {
    #[serde(rename = "actorId")]
    pub actor_id: Id,
    pub at: Timestamp,
    #[serde(
        rename = "batchId",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub batch_id: ::std::option::Option<Id>,
    pub kind: ReviewMarkEventKind,
    #[serde(rename = "operationId")]
    pub operation_id: Id,
}
///`ReviewMarkEventKind`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ReviewMarkEventKind {
    #[serde(rename = "marked")]
    Marked,
    #[serde(rename = "unmarked")]
    Unmarked,
}
impl ::std::convert::TryFrom<&str> for ReviewMarkEventKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ReviewMarkEventKind {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ReviewMarkEventKind {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Marked => f.write_str("marked"),
            Self::Unmarked => f.write_str("unmarked"),
        }
    }
}
impl ::std::str::FromStr for ReviewMarkEventKind {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "marked" => Ok(Self::Marked),
            "unmarked" => Ok(Self::Unmarked),
            _ => Err("invalid value".into()),
        }
    }
}
///`ReviewPath`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ReviewPath {
    ///The dependency edges the path follows, by ID in the snapshot manifest.
    #[serde(rename = "edgeIds")]
    pub edge_ids: ::std::vec::Vec<Id>,
    pub id: Id,
    pub origin: ReviewPathOrigin,
    pub question: Text,
    ///The narrative steps, in order.
    pub stops: ::std::vec::Vec<ReviewPathStop>,
}
///`ReviewPathOrigin`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum ReviewPathOrigin {
    #[serde(rename = "authored")]
    Authored,
    #[serde(rename = "deterministic")]
    Deterministic,
    #[serde(rename = "model")]
    Model,
}
impl ::std::convert::TryFrom<&str> for ReviewPathOrigin {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for ReviewPathOrigin {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for ReviewPathOrigin {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Authored => f.write_str("authored"),
            Self::Deterministic => f.write_str("deterministic"),
            Self::Model => f.write_str("model"),
        }
    }
}
impl ::std::str::FromStr for ReviewPathOrigin {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "authored" => Ok(Self::Authored),
            "deterministic" => Ok(Self::Deterministic),
            "model" => Ok(Self::Model),
            _ => Err("invalid value".into()),
        }
    }
}
///`ReviewPathStop`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct ReviewPathStop {
    pub anchor: Anchor,
    #[serde(rename = "fileId")]
    pub file_id: Id,
    pub reason: Text,
}
///`RevisionPermission`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum RevisionPermission {
    #[serde(rename = "full")]
    Full,
    #[serde(rename = "metadata")]
    Metadata,
    #[serde(rename = "none")]
    None,
}
impl ::std::convert::TryFrom<&str> for RevisionPermission {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for RevisionPermission {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for RevisionPermission {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Full => f.write_str("full"),
            Self::Metadata => f.write_str("metadata"),
            Self::None => f.write_str("none"),
        }
    }
}
impl ::std::str::FromStr for RevisionPermission {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "full" => Ok(Self::Full),
            "metadata" => Ok(Self::Metadata),
            "none" => Ok(Self::None),
            _ => Err("invalid value".into()),
        }
    }
}
///The contract version a document was written under.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct SchemaVersion(::std::string::String);
impl ::std::ops::Deref for SchemaVersion {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<SchemaVersion> for ::std::string::String {
    fn from(value: SchemaVersion) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for SchemaVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        { ::regress::Regex::with_flags("^[0-9]+\\.[0-9]+\\.[0-9]+$", "u").unwrap() });
        if PATTERN.find(value).is_none() {
            return Err("doesn't match pattern \"^[0-9]+\\.[0-9]+\\.[0-9]+$\"".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for SchemaVersion {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for SchemaVersion {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for SchemaVersion {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for SchemaVersion {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`Side`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum Side {
    #[serde(rename = "old")]
    Old,
    #[serde(rename = "new")]
    New,
}
impl ::std::convert::TryFrom<&str> for Side {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Side {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for Side {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Old => f.write_str("old"),
            Self::New => f.write_str("new"),
        }
    }
}
impl ::std::str::FromStr for Side {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "old" => Ok(Self::Old),
            "new" => Ok(Self::New),
            _ => Err("invalid value".into()),
        }
    }
}
///A snapshot's topology and references, apart from its patches. A count is read from its lists.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct SnapshotManifest {
    pub analyzers: ::std::vec::Vec<Producer>,
    pub comparison: Comparison,
    pub coverage: ::std::vec::Vec<Coverage>,
    pub edges: ::std::vec::Vec<DependencyEdge>,
    #[serde(rename = "evidenceIds")]
    pub evidence_ids: ::std::vec::Vec<Id>,
    pub files: ::std::vec::Vec<FileChange>,
    #[serde(
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub ownership: ::std::option::Option<SnapshotOwnership>,
    #[serde(
        rename = "patternSearch",
        default,
        deserialize_with = "::json_serde::deserialize_some",
        skip_serializing_if = "::std::option::Option::is_none"
    )]
    pub pattern_search: ::std::option::Option<PatternSearch>,
    #[serde(rename = "schemaVersion")]
    pub schema_version: SchemaVersion,
    #[serde(rename = "snapshotId")]
    pub snapshot_id: Id,
    pub subsystems: ::std::vec::Vec<Subsystem>,
    pub systems: ::std::vec::Vec<System>,
    ///The files the comparison leaves as they are that an edge, an anchor or a behavior change refers to. A file is in files or here, never in both.
    #[serde(rename = "unchangedFiles")]
    pub unchanged_files: ::std::vec::Vec<UnchangedFile>,
}
///Where the owners on each side come from. A manifest without it doesn't say.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct SnapshotOwnership {
    pub base: OwnershipSource,
    pub head: OwnershipSource,
}
///An edge, and where in its source file it comes from. The edge's `anchors` is empty: whoever assembles the snapshot builds the anchors from the spans.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct SpannedEdge {
    pub edge: DependencyEdge,
    pub spans: ::std::vec::Vec<ByteSpan>,
    ///The places in other files that the edge goes through, in order, like an operation of an API specification and then the route that answers it.
    #[serde(default, skip_serializing_if = "::std::vec::Vec::is_empty")]
    pub via: ::std::vec::Vec<FileSpan>,
}
///`Subsystem`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct Subsystem {
    pub id: Id,
    pub name: ::std::string::String,
    #[serde(rename = "systemId")]
    pub system_id: Id,
}
///`System`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct System {
    pub id: Id,
    pub name: ::std::string::String,
}
///A string with something in it.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Text(::std::string::String);
impl ::std::ops::Deref for Text {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Text> for ::std::string::String {
    fn from(value: Text) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Text {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        if value.chars().count() < 1usize {
            return Err("shorter than 1 characters".into());
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Text {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Text {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Text {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Text {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///A time in UTC, as RFC 3339 writes it.
#[derive(::serde::Serialize, Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
#[serde(transparent)]
pub struct Timestamp(::std::string::String);
impl ::std::ops::Deref for Timestamp {
    type Target = ::std::string::String;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}
impl ::std::convert::From<Timestamp> for ::std::string::String {
    fn from(value: Timestamp) -> Self {
        value.0
    }
}
impl ::std::convert::TryFrom<&str> for Timestamp {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        static PATTERN: ::std::sync::LazyLock<::regress::Regex> = ::std::sync::LazyLock::new(||
        {
            ::regress::Regex::with_flags(
                    "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$",
                    "u",
                )
                .unwrap()
        });
        if PATTERN.find(value).is_none() {
            return Err(
                "doesn't match pattern \"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]+)?Z$\""
                    .into(),
            );
        }
        Ok(Self(value.to_string()))
    }
}
impl ::std::convert::TryFrom<::std::string::String> for Timestamp {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value.as_str())
    }
}
impl ::std::fmt::Display for Timestamp {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        self.0.fmt(f)
    }
}
impl ::std::str::FromStr for Timestamp {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        ::std::convert::TryFrom::try_from(value)
    }
}
impl<'de> ::serde::Deserialize<'de> for Timestamp {
    fn deserialize<D>(deserializer: D) -> ::std::result::Result<Self, D::Error>
    where
        D: ::serde::Deserializer<'de>,
    {
        ::std::convert::TryFrom::try_from(
                ::std::string::String::deserialize(deserializer)?,
            )
            .map_err(|e: self::error::ConversionError| {
                <D::Error as ::serde::de::Error>::custom(e.to_string())
            })
    }
}
///`UnavailableApiErrorCode`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum UnavailableApiErrorCode {
    #[serde(rename = "unavailable")]
    Unavailable,
}
impl ::std::convert::TryFrom<&str> for UnavailableApiErrorCode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for UnavailableApiErrorCode {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for UnavailableApiErrorCode {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Unavailable => f.write_str("unavailable"),
        }
    }
}
impl ::std::str::FromStr for UnavailableApiErrorCode {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "unavailable" => Ok(Self::Unavailable),
            _ => Err("invalid value".into()),
        }
    }
}
///`UnavailableApiErrorReason`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum UnavailableApiErrorReason {
    #[serde(rename = "restricted")]
    Restricted,
    #[serde(rename = "binary")]
    Binary,
    #[serde(rename = "missing")]
    Missing,
}
impl ::std::convert::TryFrom<&str> for UnavailableApiErrorReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for UnavailableApiErrorReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for UnavailableApiErrorReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Restricted => f.write_str("restricted"),
            Self::Binary => f.write_str("binary"),
            Self::Missing => f.write_str("missing"),
        }
    }
}
impl ::std::str::FromStr for UnavailableApiErrorReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "restricted" => Ok(Self::Restricted),
            "binary" => Ok(Self::Binary),
            "missing" => Ok(Self::Missing),
            _ => Err("invalid value".into()),
        }
    }
}
///`UnavailableContentReason`
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Copy,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub enum UnavailableContentReason {
    #[serde(rename = "truncated")]
    Truncated,
    #[serde(rename = "binary")]
    Binary,
    #[serde(rename = "inaccessible")]
    Inaccessible,
}
impl ::std::convert::TryFrom<&str> for UnavailableContentReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::convert::TryFrom<::std::string::String> for UnavailableContentReason {
    type Error = self::error::ConversionError;
    fn try_from(
        value: ::std::string::String,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        value.parse()
    }
}
impl ::std::fmt::Display for UnavailableContentReason {
    fn fmt(&self, f: &mut ::std::fmt::Formatter<'_>) -> ::std::fmt::Result {
        match *self {
            Self::Truncated => f.write_str("truncated"),
            Self::Binary => f.write_str("binary"),
            Self::Inaccessible => f.write_str("inaccessible"),
        }
    }
}
impl ::std::str::FromStr for UnavailableContentReason {
    type Err = self::error::ConversionError;
    fn from_str(
        value: &str,
    ) -> ::std::result::Result<Self, self::error::ConversionError> {
        match value {
            "truncated" => Ok(Self::Truncated),
            "binary" => Ok(Self::Binary),
            "inaccessible" => Ok(Self::Inaccessible),
            _ => Err("invalid value".into()),
        }
    }
}
///A file the comparison leaves as it is, at the one blob both revisions have.
#[derive(
    ::serde::Deserialize,
    ::serde::Serialize,
    Clone,
    Debug,
    Eq,
    Hash,
    Ord,
    PartialEq,
    PartialOrd
)]
pub struct UnchangedFile {
    pub blob: ObjectId,
    #[serde(rename = "fileId")]
    pub file_id: Id,
    ///Subsystem IDs: none for an unmapped file, two or more for ambiguous ownership.
    #[serde(rename = "ownerIds")]
    pub owner_ids: ::std::vec::Vec<Id>,
    pub path: Text,
}
/// Error types.
pub mod error {
    /// Error from a `TryFrom` or `FromStr` implementation.
    pub struct ConversionError(::std::borrow::Cow<'static, str>);
    impl ::std::error::Error for ConversionError {}
    impl ::std::fmt::Display for ConversionError {
        fn fmt(
            &self,
            f: &mut ::std::fmt::Formatter<'_>,
        ) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Display::fmt(&self.0, f)
        }
    }
    impl ::std::fmt::Debug for ConversionError {
        fn fmt(
            &self,
            f: &mut ::std::fmt::Formatter<'_>,
        ) -> Result<(), ::std::fmt::Error> {
            ::std::fmt::Debug::fmt(&self.0, f)
        }
    }
    impl From<&'static str> for ConversionError {
        fn from(value: &'static str) -> Self {
            Self(value.into())
        }
    }
    impl From<String> for ConversionError {
        fn from(value: String) -> Self {
            Self(value.into())
        }
    }
}
