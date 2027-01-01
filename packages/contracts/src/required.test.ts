import { expect, test } from "vitest";

import { examples, unavailablePatch, withValue, without } from "./test-support";
import { validate } from "./validate";
import type { RecordName } from "./validate";

/** The last key of a path like `stops.0.anchor`. */
const keyOf = (path: string): string => path.slice(path.lastIndexOf(".") + 1);

function expectRequired(record: RecordName, document: unknown, path: string): void {
	expect(validate(record, document).ok).toBe(true);
	expect(validate(record, without(document, path))).toEqual({
		ok: false,
		issues: expect.arrayContaining([
			expect.objectContaining({ message: `must have required property '${keyOf(path)}'` }),
		]),
	});
}

// What the Architecture's contract table requires of its 7 records. The fields are written out
// here and never read from the schemas, since a list read from a schema passes on one that
// requires nothing.
const contractTable = {
	comparison: [
		"repositoryId",
		"targetTip",
		"base",
		"head",
		"method",
		"permissions",
		"engineVersion",
		"configurationVersion",
		"schemaVersion",
	],
	"file-change": [
		"fileId",
		"oldPath",
		"newPath",
		"oldBlob",
		"newBlob",
		"oldMode",
		"newMode",
		"status",
		"patchDigest",
		"ownerIds",
		"coverage",
	],
	"behavior-change": [
		"entity",
		"sectionId",
		"baseText",
		"proposedText",
		"origin",
		"evidenceIds",
		"verification",
	],
	anchor: [
		"comparisonId",
		"fileId",
		"blob",
		"target",
		"target.side",
		"target.startLine",
		"target.endLine",
		"target.contextDigest",
	],
	"review-path": [
		"question",
		"stops",
		"origin",
		"edgeIds",
		"stops.0.fileId",
		"stops.0.anchor",
		"stops.0.reason",
	],
	pattern: [
		"ruleId",
		"ruleVersion",
		"comparisonId",
		"manifestDigest",
		"candidates",
		"matches",
		"exceptions",
		"matches.0.fileId",
		"matches.0.occurrences",
		"exceptions.0.fileId",
		"exceptions.0.reason",
	],
	"review-mark": [
		"reviewerId",
		"reviewId",
		"comparisonId",
		"fileId",
		"patchDigest",
		"contextDigest",
		"operationId",
		"history",
	],
} satisfies Partial<Record<RecordName, Array<string>>>;

const tableCases = Object.entries(contractTable).flatMap(([record, paths]) =>
	paths.map((path) => ({ record: record as keyof typeof contractTable, path })),
);

test.each(tableCases)("$record rejects a document without $path", ({ record, path }) => {
	expectRequired(record, examples[record], path);
});

const request = { requestId: "req_1" };
const file = { fileId: "file_scheduler", side: "new" };
const span = { start: 0, end: 12 };
const producer = { id: "typescript", version: "1.0.0" };
const commit = "c".repeat(40);
const manifest = examples["snapshot-manifest"];
const [edge] = manifest.edges;
const unresolvedEdge = { ...edge, target: { kind: "unresolved", reference: "./missing" } };
const error = { code: "not_found", message: "No such review." };
const evidence = {
	id: "ev_cancel_check",
	kind: "check",
	revision: commit,
	source: "independent-check",
	recordedAt: "2026-01-05T10:00:00Z",
	summary: "The cancellation check fails on the head.",
	anchors: [examples.anchor],
};

const insertedLines = {
	kind: "insert-lines",
	after: [{ text: "warning " }, { value: 0 }],
	lines: [[{ text: "see " }, { value: 0 }], []],
};

const addComment = ["action.kind", "action.commentId", "action.anchor", "action.body"];
/** The actions no example holds. */
const otherActions = [
	{
		action: { kind: "unmark-file", fileId: "file_scheduler" },
		paths: ["action.kind", "action.fileId"],
	},
	{
		action: {
			kind: "mark-group",
			patternId: "cmp_1/rule",
			manifestDigest: `sha256:${"4".repeat(64)}`,
		},
		paths: ["action.kind", "action.patternId", "action.manifestDigest"],
	},
	{
		action: { kind: "undo-group", batchId: "op_1" },
		paths: ["action.kind", "action.batchId"],
	},
	...["remove-comment", "restore-comment"].map((kind) => ({
		action: { kind, commentId: "comment_1" },
		paths: ["action.kind", "action.commentId"],
	})),
	...["resolve-finding", "reopen-finding"].map((kind) => ({
		action: { kind, evidenceId: "ev_1" },
		paths: ["action.kind", "action.evidenceId"],
	})),
	{
		action: { kind: "decide", decision: "approve", body: "" },
		paths: ["action.kind", "action.decision", "action.body"],
	},
];

// What every other shape requires: the fields the 7 records need beyond the contract table, and
// the 11 records and shared shapes the table has no row for.
const otherCases: Array<{
	record: RecordName;
	of: string;
	document: unknown;
	paths: Array<string>;
}> = [
	{
		record: "comparison",
		of: "comparison",
		document: examples.comparison,
		paths: ["id", "permissions.base", "permissions.head"],
	},
	{
		record: "file-change",
		of: "file-change",
		document: examples["file-change"],
		paths: ["patch", "changedLines.added", "changedLines.removed"],
	},
	{
		record: "file-patch",
		of: "file-patch",
		document: examples["file-patch"],
		paths: [
			"comparisonId",
			"fileId",
			"patchDigest",
			"content",
			"content.kind",
			"content.hunks",
			"content.hunks.0.oldStart",
			"content.hunks.0.newStart",
			"content.hunks.0.lines",
			"content.hunks.0.lines.0.kind",
			"content.hunks.0.lines.0.text",
		],
	},
	{
		record: "file-patch",
		of: "unavailable file-patch",
		document: unavailablePatch,
		paths: ["content.kind", "content.reason"],
	},
	{
		record: "behavior-change",
		of: "behavior-change",
		document: examples["behavior-change"],
		paths: ["id", "anchors", "entity.kind", "entity.id"],
	},
	{ record: "anchor", of: "anchor", document: examples.anchor, paths: ["state", "target.kind"] },
	{
		record: "pull-request",
		of: "pull-request",
		document: examples["pull-request"],
		paths: ["id", "number", "title", "intent", "author", "openedAt"],
	},
	{
		record: "commit",
		of: "commit",
		document: examples.commit,
		paths: ["id", "comparisonId", "title", "author", "committedAt"],
	},
	{
		record: "check-run",
		of: "check-run",
		document: examples["check-run"],
		paths: ["id", "name", "result", "revision", "output", "completedAt", "evidenceIds"],
	},
	{ record: "review-path", of: "review-path", document: examples["review-path"], paths: ["id"] },
	{
		record: "pattern",
		of: "pattern",
		document: examples.pattern,
		paths: ["id", "transformation.kind", "transformation.from", "transformation.to"],
	},
	{
		record: "pattern",
		of: "pattern with inserted lines",
		document: { ...examples.pattern, transformation: insertedLines },
		paths: [
			"transformation.after",
			"transformation.lines",
			"transformation.after.0.text",
			"transformation.after.1.value",
		],
	},
	{
		record: "review-mark",
		of: "review-mark",
		document: examples["review-mark"],
		paths: ["history.0.kind", "history.0.operationId", "history.0.actorId", "history.0.at"],
	},
	{
		record: "review-event-request",
		of: "review-event-request",
		document: examples["review-event-request"],
		paths: ["operationId", "snapshotId", "action", ...addComment],
	},
	{
		record: "review-event",
		of: "review-event",
		document: examples["review-event"],
		paths: [
			"sequence",
			"operationId",
			"snapshotId",
			"action",
			"actorId",
			"reviewId",
			"comparisonId",
			"at",
			"action.kind",
			"action.fileId",
			"action.contextDigest",
		],
	},
	...otherActions.map(({ action, paths }) => ({
		record: "review-event" as const,
		of: `${action.kind} event`,
		document: { ...examples["review-event"], action },
		paths,
	})),
	{
		record: "codespace",
		of: "codespace",
		document: examples.codespace,
		paths: [
			"version",
			"systems",
			"systems.0.id",
			"systems.0.name",
			"systems.0.subsystems",
			"systems.0.subsystems.0.id",
			"systems.0.subsystems.0.name",
			"systems.0.subsystems.0.paths",
		],
	},
	{
		record: "coverage",
		of: "coverage",
		document: examples.coverage,
		paths: [
			"scope",
			"scope.kind",
			"scope.fileId",
			"capabilities",
			"capabilities.repository",
			"capabilities.repository.status",
			"capabilities.syntax",
			"capabilities.semantics",
			"capabilities.semantics.status",
			"capabilities.semantics.reason",
			"capabilities.framework",
			"capabilities.framework.status",
			"capabilities.framework.reason",
			"capabilities.verification",
		],
	},
	{
		record: "coverage",
		of: "coverage of a project root",
		document: { ...examples.coverage, scope: { kind: "root", path: "services/api" } },
		paths: ["scope.kind", "scope.path"],
	},
	{
		record: "snapshot-manifest",
		of: "snapshot-manifest",
		document: manifest,
		paths: [
			"schemaVersion",
			"snapshotId",
			"comparison",
			"analyzers",
			"analyzers.0.id",
			"analyzers.0.version",
			"systems",
			"systems.0.id",
			"systems.0.name",
			"subsystems",
			"subsystems.0.id",
			"subsystems.0.name",
			"subsystems.0.systemId",
			"ownership.base",
			"ownership.base.source",
			"ownership.head",
			"files",
			"unchangedFiles",
			"unchangedFiles.0.fileId",
			"unchangedFiles.0.path",
			"unchangedFiles.0.blob",
			"unchangedFiles.0.ownerIds",
			"edges",
			"edges.0.id",
			"edges.0.kind",
			"edges.0.sourceFileId",
			"edges.0.target",
			"edges.0.target.kind",
			"edges.0.target.fileId",
			"edges.0.status",
			"edges.0.producer",
			"edges.0.anchors",
			"coverage",
			"evidenceIds",
		],
	},
	{
		record: "snapshot-manifest",
		of: "snapshot-manifest with an unresolved edge",
		document: { ...manifest, edges: [unresolvedEdge] },
		paths: ["edges.0.target.kind", "edges.0.target.reference"],
	},
	{
		record: "evidence",
		of: "evidence",
		document: evidence,
		paths: ["id", "kind", "revision", "source", "recordedAt", "summary", "anchors"],
	},
	{
		record: "analyzer-message",
		of: "analyze message",
		document: { type: "analyze", ...request, protocolVersion: 1, base: commit, head: commit },
		paths: ["type", "requestId", "protocolVersion", "base", "head"],
	},
	{
		record: "analyzer-message",
		of: "index message",
		document: { type: "index", ...request, name: "index.scip", commit, content: "data" },
		paths: ["type", "requestId", "name", "commit", "content"],
	},
	{
		record: "analyzer-message",
		of: "chunk message",
		document: { type: "chunk", ...request, index: 0, last: true, data: "" },
		paths: ["type", "requestId", "index", "last", "data"],
	},
	{
		record: "analyzer-message",
		of: "file message",
		document: {
			type: "file",
			...request,
			...file,
			path: "src/execution/scheduler.ts",
			blob: "d".repeat(40),
			content: "text",
		},
		paths: ["type", "requestId", "fileId", "side", "path", "blob", "content"],
	},
	{
		record: "analyzer-message",
		of: "source message",
		document: examples["analyzer-message"],
		paths: ["type", "requestId", "fileId", "side", "index", "last", "data"],
	},
	{
		record: "analyzer-message",
		of: "end message",
		document: { type: "end", ...request, files: 1 },
		paths: ["type", "requestId", "files"],
	},
	{
		record: "analyzer-message",
		of: "cancel message",
		document: { type: "cancel", ...request },
		paths: ["type", "requestId"],
	},
	{
		record: "analyzer-message",
		of: "facts message",
		document: {
			type: "facts",
			...request,
			...file,
			producer,
			declarations: [{ name: "schedule", kind: "function", span }],
			references: [{ name: "./executor", kind: "import", span }],
			edges: [{ edge, spans: [span], via: [{ fileId: "file_openapi", span }] }],
		},
		paths: [
			"type",
			"requestId",
			"fileId",
			"side",
			"producer",
			"producer.id",
			"producer.version",
			"declarations",
			"declarations.0.name",
			"declarations.0.kind",
			"declarations.0.span",
			"references",
			"references.0.name",
			"references.0.kind",
			"references.0.span",
			"edges",
			"edges.0.edge",
			"edges.0.spans",
			"edges.0.spans.0.start",
			"edges.0.spans.0.end",
			"edges.0.via.0.fileId",
			"edges.0.via.0.span",
		],
	},
	{
		record: "analyzer-message",
		of: "diagnostic message",
		document: {
			type: "diagnostic",
			...request,
			severity: "warning",
			message: "The index is for another revision.",
			file,
			span,
			producer,
		},
		paths: [
			"type",
			"requestId",
			"severity",
			"message",
			"file.fileId",
			"file.side",
			"span.start",
			"span.end",
			"producer.id",
		],
	},
	{
		record: "analyzer-message",
		of: "coverage message",
		document: { type: "coverage", ...request, side: "new", coverage: examples.coverage },
		paths: ["type", "requestId", "side", "coverage"],
	},
	{
		record: "analyzer-message",
		of: "complete message",
		document: { type: "complete", ...request, analyzers: [producer] },
		paths: ["type", "requestId", "analyzers", "analyzers.0.id", "analyzers.0.version"],
	},
	{
		record: "analyzer-message",
		of: "failed message",
		document: { type: "failed", ...request, message: "The engine stopped." },
		paths: ["type", "requestId", "message"],
	},
	{ record: "api-error", of: "api-error", document: error, paths: ["code", "message"] },
	{
		record: "api-error",
		of: "unavailable api-error",
		document: examples["api-error"],
		paths: ["code", "message", "reason"],
	},
	{
		record: "api-error",
		of: "incompatible_schema_version api-error",
		document: { ...error, code: "incompatible_schema_version", found: "2.0.0", supported: "1.0.0" },
		paths: ["code", "message", "found", "supported"],
	},
];

test.each(otherCases.flatMap(({ paths, ...rest }) => paths.map((path) => ({ ...rest, path }))))(
	"$of requires $path",
	({ record, document, path }) => {
		expectRequired(record, document, path);
	},
);

test("a changed file needs no line totals, since its text may not be there", () => {
	expect(validate("file-change", without(examples["file-change"], "changedLines")).ok).toBe(true);
});

test("a file-patch takes no hunks, and every reason a file change has for missing text", () => {
	const patch = examples["file-patch"];
	expect(validate("file-patch", withValue(patch, "content.hunks", [])).ok).toBe(true);
	for (const reason of ["truncated", "binary", "inaccessible"]) {
		const missing = withValue(unavailablePatch, "content.reason", reason);
		expect(validate("file-patch", missing).ok).toBe(true);
		expect(validate("file-change", { ...examples["file-change"], patch: reason }).ok).toBe(true);
	}
	const complete = withValue(unavailablePatch, "content.reason", "complete");
	expect(validate("file-patch", complete).ok).toBe(false);
});

test("a review mark and its events take a batch ID, and need none", () => {
	const mark = examples["review-mark"];
	expect(validate("review-mark", { ...mark, batchId: "batch_1" }).ok).toBe(true);
	expect(validate("review-mark", without(mark, "history.0.batchId")).ok).toBe(true);
});

test("a diagnostic message needs no file, span or producer", () => {
	const document = { type: "diagnostic", ...request, severity: "info", message: "It ran." };
	expect(validate("analyzer-message", document).ok).toBe(true);
});

test("an index message takes an index that no commit is known for", () => {
	const document = {
		type: "index",
		...request,
		name: "index.scip",
		commit: null,
		content: "truncated",
	};
	expect(validate("analyzer-message", document).ok).toBe(true);
});
