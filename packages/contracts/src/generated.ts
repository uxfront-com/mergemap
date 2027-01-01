// Generated from schemas/ by scripts/generate.ts. Change a schema, then run `pnpm run generate`.

export const SCHEMA_VERSION = "6.3.0";

export const PROTOCOL_VERSION = 1;

/**
 * One line of the newline-delimited exchange between the runner and the engine. A line is at most 1 MiB (1048576 bytes), and all the lines of a request at most 512 MiB (536870912 bytes), without those of its indexes.
 */
export type AnalyzerMessage =
	| AnalyzeMessage
	| IndexMessage
	| ChunkMessage
	| FileMessage
	| SourceMessage
	| EndMessage
	| CancelMessage
	| FactsMessage
	| DiagnosticMessage
	| CoverageMessage
	| CompleteMessage
	| FailedMessage;
/**
 * What the request carries of an index. Only `data` has `chunk` messages after it. An index that takes the request's indexes over 128 MiB (134217728 bytes) together is sent as `truncated`.
 */
export type IndexContent = "data" | "truncated";
export type Capability = AvailableCapability | PartialCapability | UnavailableCapability;
/**
 * The body of every API error. An unknown and a forbidden resource both get not_found. refused is for a request that isn't allowed wherever it points, rate_limited for one that came too soon after others, and internal_error for an unexpected failure.
 */
export type ApiError = PlainApiError | UnavailableApiError | IncompatibleSchemaVersionApiError;
/**
 * No two systems share one, and no two subsystems do.
 */
export type CodespaceId = string;
export type RevisionPermission = "full" | "metadata" | "none";
/**
 * A Git file mode, like 100644.
 */
export type FileMode = string;
/**
 * The edit a rule makes, as it was read from the comparison. It quotes the files' text.
 */
export type PatternTransformation = ReplaceTextTransformation | InsertLinesTransformation;
/**
 * A piece of a line: a fixed text, or a place whose text varies.
 */
export type LinePart = TextPart | ValuePart;
/**
 * A line in parts, without its line break. A blank line has none.
 */
export type LineForm = Array<LinePart>;
/**
 * One thing a reviewer did. It never holds the mark or the state that results.
 */
export type ReviewAction =
	| MarkFileAction
	| UnmarkFileAction
	| MarkGroupAction
	| UndoGroupAction
	| AddCommentAction
	| RemoveCommentAction
	| RestoreCommentAction
	| ResolveFindingAction
	| ReopenFindingAction
	| DecideAction;
/**
 * How the search for repeated edits ended. Only a complete one finds any, and a manifest without it doesn't say.
 */
export type PatternSearch = "complete" | "too-large" | "out-of-time" | "failed";

/**
 * Each record `validate` can check, by name.
 */
export interface Records {
	"analyzer-message": AnalyzerMessage;
	anchor: Anchor;
	"api-error": ApiError;
	"behavior-change": BehaviorChange;
	"check-run": CheckRun;
	codespace: Codespace;
	commit: Commit;
	comparison: Comparison;
	coverage: Coverage;
	evidence: Evidence;
	"file-change": FileChange;
	"file-patch": FilePatch;
	pattern: Pattern;
	"pull-request": PullRequest;
	"review-event": ReviewEvent;
	"review-event-request": ReviewEventRequest;
	"review-mark": ReviewMark;
	"review-path": ReviewPath;
	"snapshot-manifest": SnapshotManifest;
}
/**
 * Opens a request. Its indexes follow if it has any, then its files, then `end`.
 */
export interface AnalyzeMessage {
	type: "analyze";
	requestId: string;
	protocolVersion: number;
	base: string;
	head: string;
}
/**
 * A SCIP index of the code of one side. The engine uses it only when it's shown to match that side.
 */
export interface IndexMessage {
	type: "index";
	requestId: string;
	/**
	 * The name of the index's file, without its folder.
	 */
	name: string;
	/**
	 * The commit the index was made from, or null when nothing says so.
	 */
	commit: string | null;
	content: IndexContent;
}
/**
 * One chunk of the `data` index announced just before it.
 */
export interface ChunkMessage {
	type: "chunk";
	requestId: string;
	/**
	 * The chunk's place in its index, from 0.
	 */
	index: number;
	last: boolean;
	/**
	 * At most 128 KiB (131072 bytes) of the index, as base64 with its padding. Empty for an empty index.
	 */
	data: string;
}
/**
 * One file on one side: `old` is the base and `new` is the head. A request has at most 200000, both sides together.
 */
export interface FileMessage {
	type: "file";
	requestId: string;
	fileId: string;
	side: "old" | "new";
	/**
	 * A string with something in it.
	 */
	path: string;
	blob: string;
	/**
	 * What the request carries of the file. Only `text` has `source` messages after it. A file whose text is over 10 MiB (10485760 bytes) is sent as `truncated`.
	 */
	content: "text" | "binary" | "truncated" | "inaccessible";
}
/**
 * One chunk of the `text` file announced just before it.
 */
export interface SourceMessage {
	type: "source";
	requestId: string;
	fileId: string;
	side: "old" | "new";
	/**
	 * The chunk's place in its file, from 0.
	 */
	index: number;
	last: boolean;
	/**
	 * At most 128 KiB (131072 bytes) of the text as UTF-8, split between characters. Empty for an empty file.
	 */
	data: string;
}
/**
 * Closes a request, so the engine can tell a whole one from a cut one.
 */
export interface EndMessage {
	type: "end";
	requestId: string;
	/**
	 * How many `file` messages came before it.
	 */
	files: number;
}
export interface CancelMessage {
	type: "cancel";
	requestId: string;
}
/**
 * What one adapter found in one file.
 */
export interface FactsMessage {
	type: "facts";
	requestId: string;
	fileId: string;
	side: "old" | "new";
	producer: Producer;
	declarations: Array<Declaration>;
	references: Array<Reference>;
	edges: Array<SpannedEdge>;
	/**
	 * Whether each link from this file that the other side has from the same producer, and this side lacks, is known to be gone. False when one may only have been left out here. A producer that never compares the sides leaves it out.
	 */
	linksComplete?: boolean;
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
 * A name a file declares.
 */
export interface Declaration {
	/**
	 * A string with something in it.
	 */
	name: string;
	kind: "function" | "class" | "type" | "value" | "module";
	span: ByteSpan;
}
/**
 * A byte range in the original blob.
 */
export interface ByteSpan {
	start: number;
	end: number;
}
/**
 * A name a file uses from elsewhere, as the file writes it.
 */
export interface Reference {
	/**
	 * A string with something in it.
	 */
	name: string;
	kind: "import" | "call";
	span: ByteSpan;
}
/**
 * An edge, and where in its source file it comes from. The edge's `anchors` is empty: whoever assembles the snapshot builds the anchors from the spans.
 */
export interface SpannedEdge {
	edge: DependencyEdge;
	spans: Array<ByteSpan>;
	/**
	 * The places in other files that the edge goes through, in order, like an operation of an API specification and then the route that answers it.
	 */
	via?: Array<FileSpan>;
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
	/**
	 * The edge's status on the base, only where it differs from `status`, which is then the head's.
	 */
	oldStatus?: "resolved" | "unresolved" | "candidate";
	producer: Producer;
	/**
	 * The places in the source file, then those in each file the relationship goes through.
	 */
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
/**
 * A byte range in a file of the same side.
 */
export interface FileSpan {
	fileId: string;
	span: ByteSpan;
}
export interface DiagnosticMessage {
	type: "diagnostic";
	requestId: string;
	severity: "error" | "warning" | "info";
	/**
	 * A string with something in it.
	 */
	message: string;
	file?: FileSide;
	span?: ByteSpan;
	producer?: Producer;
}
/**
 * A file on one side of the comparison.
 */
export interface FileSide {
	fileId: string;
	side: "old" | "new";
}
export interface CoverageMessage {
	type: "coverage";
	requestId: string;
	side: "old" | "new";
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
/**
 * The last message of an answered request. A result counts only with it.
 */
export interface CompleteMessage {
	type: "complete";
	requestId: string;
	/**
	 * The engine first, then each adapter it ran with, then `http` when it linked a call to an API, and `scip` when it used an index.
	 */
	analyzers: Array<Producer>;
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
	code:
		| "invalid_request"
		| "unauthenticated"
		| "not_found"
		| "conflict"
		| "cursor_expired"
		| "refused"
		| "rate_limited"
		| "internal_error";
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
 * One check that ran on a revision, or still does.
 */
export interface CheckRun {
	id: string;
	/**
	 * A string with something in it.
	 */
	name: string;
	result: "pending" | "passed" | "failed" | "warning" | "cancelled" | "skipped";
	/**
	 * The revision it tested, which may not be the head.
	 */
	revision: string;
	output: string;
	/**
	 * Null until it finishes.
	 */
	completedAt: string | null;
	/**
	 * The findings it supports.
	 */
	evidenceIds: Array<string>;
}
/**
 * The `codespace.json` at the root of a repository: its systems, their subsystems and the paths each one owns.
 */
export interface Codespace {
	/**
	 * The version of this format. 1 is the only one so far.
	 */
	version: number;
	systems: Array<CodespaceSystem>;
}
export interface CodespaceSystem {
	id: CodespaceId;
	/**
	 * A string with something in it.
	 */
	name: string;
	subsystems: Array<CodespaceSubsystem>;
}
export interface CodespaceSubsystem {
	id: CodespaceId;
	/**
	 * A string with something in it.
	 */
	name: string;
	/**
	 * Files, and folders with everything under them, from the root of the repository. A slash at the end is optional, and there are no wildcards.
	 *
	 * Items: A string with something in it.
	 */
	paths: Array<string>;
}
/**
 * One commit of a pull request. Its files are the snapshot manifest of its own comparison.
 */
export interface Commit {
	/**
	 * The commit's object ID.
	 */
	id: string;
	/**
	 * The comparison from the commit's parent to the commit.
	 */
	comparisonId: string;
	title: string;
	/**
	 * A string with something in it.
	 */
	author: string;
	/**
	 * A time in UTC, as RFC 3339 writes it.
	 */
	committedAt: string;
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
	changedLines?: ChangedLines;
}
/**
 * How many lines the change adds and removes. Left out when the text isn't there to count.
 */
export interface ChangedLines {
	added: number;
	removed: number;
}
/**
 * One changed file's diff, computed from the exact text of its two blobs, or the reason there is none.
 */
export interface FilePatch {
	comparisonId: string;
	fileId: string;
	patchDigest: string;
	content: HunksContent | UnavailableContent;
}
export interface HunksContent {
	kind: "hunks";
	/**
	 * Empty when both sides have the same text, so only the path or the mode changed.
	 */
	hunks: Array<PatchHunk>;
}
/**
 * Changed lines that are near each other, with the unchanged lines around them.
 */
export interface PatchHunk {
	/**
	 * The number of the hunk's first line on the old side, or 1 when that side has no text.
	 */
	oldStart: number;
	/**
	 * The number of the hunk's first line on the new side, or 1 when that side has no text.
	 */
	newStart: number;
	lines: Array<PatchLine>;
}
export interface PatchLine {
	kind: "context" | "added" | "removed";
	/**
	 * The line with its `\n`, which a file's last line may lack.
	 */
	text: string;
}
export interface UnavailableContent {
	kind: "unavailable";
	reason: "truncated" | "binary" | "inaccessible";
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
	/**
	 * Left out when the rule has no such form, or when the text may not be shown.
	 */
	transformation?: PatternTransformation;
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
/**
 * Every whole occurrence of one text in a line becomes another.
 */
export interface ReplaceTextTransformation {
	kind: "replace-text";
	/**
	 * A string with something in it.
	 */
	from: string;
	/**
	 * Empty when the edit deletes the text.
	 */
	to: string;
}
/**
 * The same lines go in after each line of one form.
 */
export interface InsertLinesTransformation {
	kind: "insert-lines";
	/**
	 * The form of the line that the new ones go after.
	 */
	after: LineForm;
	/**
	 * The new lines, in order.
	 */
	lines: Array<LineForm>;
}
export interface TextPart {
	text: string;
}
export interface ValuePart {
	/**
	 * Which varying text it is: one run of letters or of digits. The same number is the same text in the whole edit.
	 */
	value: number;
}
/**
 * What the provider says of the pull request a review is on.
 */
export interface PullRequest {
	id: string;
	number: number;
	/**
	 * A string with something in it.
	 */
	title: string;
	/**
	 * What the author says the change is for. Empty when they gave none.
	 */
	intent: string;
	/**
	 * A string with something in it.
	 */
	author: string;
	/**
	 * A time in UTC, as RFC 3339 writes it.
	 */
	openedAt: string;
	/**
	 * The provider's page of the commits. It becomes a link, so it is `https` only.
	 */
	commitsUrl?: string;
}
/**
 * One action on a review, with what the server set: its sequence, its actor, its review and comparison, and its time.
 */
export interface ReviewEvent {
	/**
	 * The event's place in its review, which only goes up. It's the cursor to read on from.
	 */
	sequence: number;
	/**
	 * One ID for each thing a reviewer does. A retry repeats it.
	 */
	operationId: string;
	/**
	 * The snapshot the reviewer had open.
	 */
	snapshotId: string;
	action: ReviewAction;
	actorId: string;
	reviewId: string;
	comparisonId: string;
	/**
	 * A time in UTC, as RFC 3339 writes it.
	 */
	at: string;
}
export interface MarkFileAction {
	kind: "mark-file";
	fileId: string;
	/**
	 * What the reviewer saw of the file, as a review mark's `contextDigest` says it.
	 */
	contextDigest: string;
}
export interface UnmarkFileAction {
	kind: "unmark-file";
	fileId: string;
}
/**
 * Marks every file of a pattern's group that the reviewer hasn't marked. The event's operation ID is the ID of the batch.
 */
export interface MarkGroupAction {
	kind: "mark-group";
	patternId: string;
	/**
	 * The pattern's `manifestDigest` as the reviewer was shown it. Another one is refused.
	 */
	manifestDigest: string;
}
/**
 * Takes off the marks that a batch made and that are still its own.
 */
export interface UndoGroupAction {
	kind: "undo-group";
	batchId: string;
}
export interface AddCommentAction {
	kind: "add-comment";
	commentId: string;
	anchor: Anchor;
	/**
	 * A string with something in it.
	 */
	body: string;
}
export interface RemoveCommentAction {
	kind: "remove-comment";
	commentId: string;
}
/**
 * Puts back a comment that was removed.
 */
export interface RestoreCommentAction {
	kind: "restore-comment";
	commentId: string;
}
/**
 * Says that the reviewer is done with a finding of the snapshot. It's their own status.
 */
export interface ResolveFindingAction {
	kind: "resolve-finding";
	evidenceId: string;
}
/**
 * Opens a finding again that the reviewer resolved.
 */
export interface ReopenFindingAction {
	kind: "reopen-finding";
	evidenceId: string;
}
export interface DecideAction {
	kind: "decide";
	decision: "approve" | "comment" | "request-changes";
	body: string;
}
/**
 * What a reviewer asks to add to a review. The server sets who asked and when.
 */
export interface ReviewEventRequest {
	/**
	 * One ID for each thing a reviewer does. A retry repeats it.
	 */
	operationId: string;
	/**
	 * The snapshot the reviewer had open.
	 */
	snapshotId: string;
	action: ReviewAction;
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
	ownership?: SnapshotOwnership;
	files: Array<FileChange>;
	/**
	 * The files the comparison leaves as they are that an edge, an anchor or a behavior change refers to. A file is in files or here, never in both.
	 */
	unchangedFiles: Array<UnchangedFile>;
	edges: Array<DependencyEdge>;
	coverage: Array<Coverage>;
	evidenceIds: Array<string>;
	patternSearch?: PatternSearch;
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
 * Where the owners on each side come from. A manifest without it doesn't say.
 */
export interface SnapshotOwnership {
	base: OwnershipSource;
	head: OwnershipSource;
}
export interface OwnershipSource {
	/**
	 * `directories` means the owners are inferred from the folders, since `codespace.json` gave none.
	 */
	source: "codespace" | "directories";
	/**
	 * Why the revision's `codespace.json` couldn't be used, in one sentence.
	 */
	problem?: string;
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
