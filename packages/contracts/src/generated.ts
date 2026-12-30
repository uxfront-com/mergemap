// Generated from schemas/ by scripts/generate.ts. Change a schema, then run `pnpm run generate`.

export const SCHEMA_VERSION = "2.0.0";

/**
 * One line of the newline-delimited exchange between the runner and the engine.
 */
export type AnalyzerMessage =
	| AnalyzeMessage
	| SourceMessage
	| CancelMessage
	| FactsMessage
	| DiagnosticMessage
	| CoverageMessage
	| CompleteMessage
	| FailedMessage;
export type Capability = AvailableCapability | PartialCapability | UnavailableCapability;
/**
 * The body of every API error. An unknown and a forbidden resource both get not_found.
 */
export type ApiError = PlainApiError | UnavailableApiError | IncompatibleSchemaVersionApiError;
export type RevisionPermission = "full" | "metadata" | "none";
/**
 * A Git file mode, like 100644.
 */
export type FileMode = string;

/**
 * Each record `validate` can check, by name.
 */
export interface Records {
	"analyzer-message": AnalyzerMessage;
	anchor: Anchor;
	"api-error": ApiError;
	"behavior-change": BehaviorChange;
	comparison: Comparison;
	coverage: Coverage;
	evidence: Evidence;
	"file-change": FileChange;
	pattern: Pattern;
	"review-mark": ReviewMark;
	"review-path": ReviewPath;
	"snapshot-manifest": SnapshotManifest;
}
export interface AnalyzeMessage {
	type: "analyze";
	requestId: string;
	protocolVersion: number;
	base: string;
	head: string;
}
export interface SourceMessage {
	type: "source";
	requestId: string;
	revision: string;
	/**
	 * A string with something in it.
	 */
	path: string;
	blob: string;
	/**
	 * The chunk's place in its file, from 0.
	 */
	index: number;
	last: boolean;
	data: string;
}
export interface CancelMessage {
	type: "cancel";
	requestId: string;
}
export interface FactsMessage {
	type: "facts";
	requestId: string;
	edges: Array<DependencyEdge>;
}
/**
 * One directed relationship from a file, kept apart from any review path's narrative steps.
 */
export interface DependencyEdge {
	id: string;
	kind:
		| "imports"
		| "calls"
		| "implements"
		| "extends"
		| "publishes"
		| "subscribes"
		| "http"
		| "grpc"
		| "reads"
		| "writes"
		| "configures";
	sourceFileId: string;
	target: FileEdgeTarget | UnresolvedEdgeTarget;
	status: "resolved" | "unresolved" | "candidate";
	producer: Producer;
	anchors: Array<Anchor>;
}
export interface FileEdgeTarget {
	kind: "file";
	fileId: string;
}
export interface UnresolvedEdgeTarget {
	kind: "unresolved";
	/**
	 * A string with something in it.
	 */
	reference: string;
}
/**
 * The analyzer or adapter that produced a fact.
 */
export interface Producer {
	id: string;
	/**
	 * A string with something in it.
	 */
	version: string;
}
/**
 * Where evidence, a comment or a stop attaches. A line range always carries its blob and its context digest.
 */
export interface Anchor {
	comparisonId: string;
	fileId: string;
	blob: string;
	state: "current" | "outdated" | "obsolete";
	target: FileTarget | LinesTarget;
}
export interface FileTarget {
	kind: "file";
}
export interface LinesTarget {
	kind: "lines";
	side: "old" | "new";
	startLine: number;
	endLine: number;
	contextDigest: string;
}
export interface DiagnosticMessage {
	type: "diagnostic";
	requestId: string;
	severity: "error" | "warning" | "info";
	/**
	 * A string with something in it.
	 */
	message: string;
	/**
	 * A string with something in it.
	 */
	path?: string;
	span?: ByteSpan;
}
/**
 * A byte range in the original blob.
 */
export interface ByteSpan {
	start: number;
	end: number;
}
export interface CoverageMessage {
	type: "coverage";
	requestId: string;
	coverage: Coverage;
}
/**
 * What analysis reached, for one file or one project root.
 */
export interface Coverage {
	scope: FileScope | RootScope;
	capabilities: Capabilities;
}
export interface FileScope {
	kind: "file";
	fileId: string;
}
export interface RootScope {
	kind: "root";
	path: string;
}
export interface Capabilities {
	repository: Capability;
	syntax: Capability;
	semantics: Capability;
	framework: Capability;
	verification: Capability;
}
export interface AvailableCapability {
	status: "available";
}
export interface PartialCapability {
	status: "partial";
	/**
	 * A string with something in it.
	 */
	reason: string;
}
export interface UnavailableCapability {
	status: "unavailable";
	/**
	 * A string with something in it.
	 */
	reason: string;
}
export interface CompleteMessage {
	type: "complete";
	requestId: string;
}
export interface FailedMessage {
	type: "failed";
	requestId: string;
	/**
	 * A string with something in it.
	 */
	message: string;
}
export interface PlainApiError {
	code: "invalid_request" | "unauthenticated" | "not_found" | "conflict" | "cursor_expired";
	/**
	 * A string with something in it.
	 */
	message: string;
}
export interface UnavailableApiError {
	code: "unavailable";
	/**
	 * A string with something in it.
	 */
	message: string;
	reason: "restricted" | "binary" | "missing";
}
export interface IncompatibleSchemaVersionApiError {
	code: "incompatible_schema_version";
	/**
	 * A string with something in it.
	 */
	message: string;
	found: string;
	supported: string;
}
export interface BehaviorChange {
	id: string;
	entity: BehaviorEntity;
	sectionId: string;
	/**
	 * Null when the base has no authored text: Undocumented.
	 */
	baseText: string | null;
	/**
	 * Null when the head removes the section.
	 */
	proposedText: string | null;
	origin: "authored" | "model";
	evidenceIds: Array<string>;
	verification: "verified" | "unverified" | "failed";
	anchors: Array<Anchor>;
}
export interface BehaviorEntity {
	kind: "system" | "subsystem" | "file";
	id: string;
}
/**
 * The pinned pair of revisions a review reads.
 */
export interface Comparison {
	id: string;
	repositoryId: string;
	targetTip: string;
	base: string;
	head: string;
	/**
	 * How the base was chosen.
	 */
	method: "merge-base" | "provider" | "explicit";
	permissions: ComparisonPermissions;
	/**
	 * A string with something in it.
	 */
	engineVersion: string;
	/**
	 * A string with something in it.
	 */
	configurationVersion: string;
	/**
	 * The contract version a document was written under.
	 */
	schemaVersion: string;
}
/**
 * What the viewer may read of each revision.
 */
export interface ComparisonPermissions {
	base: RevisionPermission;
	head: RevisionPermission;
}
/**
 * A check's result, a rule violation or a hypothesis, attached to a revision.
 */
export interface Evidence {
	id: string;
	kind: "check" | "rule" | "hypothesis";
	revision: string;
	source: "personal-runner" | "dedicated-runner" | "managed-job" | "independent-check";
	/**
	 * A time in UTC, as RFC 3339 writes it.
	 */
	recordedAt: string;
	summary: string;
	anchors: Array<Anchor>;
}
/**
 * One changed file. A side the change has no value for is null.
 */
export interface FileChange {
	fileId: string;
	oldPath: string | null;
	newPath: string | null;
	oldBlob: string | null;
	newBlob: string | null;
	oldMode: FileMode | null;
	newMode: FileMode | null;
	status: "added" | "removed" | "modified" | "renamed";
	/**
	 * Whether the patch text is all there, so missing text never reads as an empty diff.
	 */
	patch: "complete" | "truncated" | "binary" | "inaccessible";
	patchDigest: string;
	/**
	 * Subsystem IDs: none for an unmapped file, two or more for ambiguous ownership.
	 */
	ownerIds: Array<string>;
	coverage: "complete" | "partial";
}
export interface Pattern {
	id: string;
	ruleId: string;
	/**
	 * A string with something in it.
	 */
	ruleVersion: string;
	comparisonId: string;
	manifestDigest: string;
	/**
	 * The file IDs the rule was tried on. With manifestDigest, the immutable candidate manifest.
	 */
	candidates: Array<string>;
	matches: Array<PatternMatch>;
	/**
	 * Candidates that stay out of the group.
	 */
	exceptions: Array<PatternException>;
}
export interface PatternMatch {
	fileId: string;
	/**
	 * How many times the rule applies in the file.
	 */
	occurrences: number;
}
export interface PatternException {
	fileId: string;
	/**
	 * A string with something in it.
	 */
	reason: string;
}
export interface ReviewMark {
	reviewerId: string;
	reviewId: string;
	comparisonId: string;
	fileId: string;
	patchDigest: string;
	contextDigest: string;
	operationId: string;
	batchId?: string;
	/**
	 * Every event on the mark, oldest first, so undo and reconsideration read the events.
	 */
	history: Array<ReviewMarkEvent>;
}
export interface ReviewMarkEvent {
	kind: "marked" | "unmarked";
	operationId: string;
	batchId?: string;
	actorId: string;
	/**
	 * A time in UTC, as RFC 3339 writes it.
	 */
	at: string;
}
export interface ReviewPath {
	id: string;
	/**
	 * A string with something in it.
	 */
	question: string;
	/**
	 * The narrative steps, in order.
	 */
	stops: Array<ReviewPathStop>;
	origin: "authored" | "deterministic" | "model";
	/**
	 * The dependency edges the path follows, by ID in the snapshot manifest.
	 */
	edgeIds: Array<string>;
}
export interface ReviewPathStop {
	fileId: string;
	anchor: Anchor;
	/**
	 * A string with something in it.
	 */
	reason: string;
}
/**
 * A snapshot's topology and references, apart from its patches. A count is read from its lists.
 */
export interface SnapshotManifest {
	/**
	 * The contract version a document was written under.
	 */
	schemaVersion: string;
	snapshotId: string;
	comparison: Comparison;
	analyzers: Array<Producer>;
	systems: Array<System>;
	subsystems: Array<Subsystem>;
	files: Array<FileChange>;
	/**
	 * The files the comparison leaves as they are that an edge or an anchor refers to. A file is in files or here, never in both.
	 */
	unchangedFiles: Array<UnchangedFile>;
	edges: Array<DependencyEdge>;
	coverage: Array<Coverage>;
	evidenceIds: Array<string>;
}
export interface System {
	id: string;
	name: string;
}
export interface Subsystem {
	id: string;
	name: string;
	systemId: string;
}
/**
 * A file the comparison leaves as it is, at the one blob both revisions have.
 */
export interface UnchangedFile {
	fileId: string;
	/**
	 * A string with something in it.
	 */
	path: string;
	blob: string;
	/**
	 * Subsystem IDs: none for an unmapped file, two or more for ambiguous ownership.
	 */
	ownerIds: Array<string>;
}
