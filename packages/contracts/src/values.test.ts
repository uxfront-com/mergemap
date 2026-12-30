import { expect, test } from "vitest";

import { examples, withValue } from "./test-support";
import type { Json } from "./test-support";
import { validate } from "./validate";
import type { RecordName } from "./validate";

const commit = "c".repeat(40);
// One more than the largest integer the contract takes, which fits 32 bits in every language.
const tooLarge = 2 ** 32;

/** A value a schema refuses, at a path in a record's example. */
type Case = [record: keyof typeof examples, path: string, value: Json];

const cases: Array<Case> = [
	["pull-request", "number", 0],
	["pull-request", "number", tooLarge],
	["pull-request", "title", ""],
	["pull-request", "author", ""],
	["pull-request", "openedAt", "yesterday"],
	["pull-request", "commitsUrl", "http://example.com/commits"],
	["pull-request", "commitsUrl", "javascript:alert(1)//https://"],
	["pull-request", "commitsUrl", null],
	["commit", "id", "main"],
	["commit", "comparisonId", ""],
	["commit", "committedAt", "2026-01-05"],
	["check-run", "name", ""],
	["check-run", "result", "succeeded"],
	["check-run", "revision", "main"],
	["check-run", "output", null],
	["check-run", "completedAt", ""],
	["check-run", "evidenceIds", [""]],
	["codespace", "version", 0],
	["codespace", "version", 1.5],
	["codespace", "version", "1"],
	["codespace", "version", tooLarge],
	["codespace", "systems", {}],
	["codespace", "systems.0.id", ""],
	["codespace", "systems.0.id", "inferred-system:src"],
	["codespace", "systems.0.id", "-engine"],
	["codespace", "systems.0.id", "engine\n"],
	["codespace", "systems.0.name", ""],
	["codespace", "systems.0.subsystems", {}],
	["codespace", "systems.0.subsystems.0.id", "the scheduler"],
	["codespace", "systems.0.subsystems.0.name", ""],
	["codespace", "systems.0.subsystems.0.paths", "src/"],
	["codespace", "systems.0.subsystems.0.paths", [""]],
	["codespace", "systems.0.subsystems.0.paths", [7]],
	["comparison", "id", ""],
	["comparison", "head", "main"],
	["comparison", "head", commit.toUpperCase()],
	["comparison", "head", "c".repeat(41)],
	["comparison", "method", "guess"],
	["comparison", "permissions.base", "some"],
	["comparison", "engineVersion", ""],
	["comparison", "configurationVersion", ""],
	["comparison", "schemaVersion", "1.0"],
	["comparison", "schemaVersion", "v1.0.0"],
	["file-change", "oldPath", 7],
	["file-change", "oldBlob", "none"],
	["file-change", "newBlob", 0],
	["file-change", "oldMode", "644"],
	["file-change", "newMode", "100648"],
	["file-change", "status", "copied"],
	["file-change", "patch", "empty"],
	["file-change", "patchDigest", "2".repeat(64)],
	["file-change", "patchDigest", `md5:${"2".repeat(64)}`],
	["file-change", "ownerIds", "sub_execution"],
	["file-change", "ownerIds", [""]],
	["file-change", "coverage", "none"],
	["file-change", "changedLines", null],
	["file-change", "changedLines.added", -1],
	["file-change", "changedLines.removed", 0.5],
	["file-change", "changedLines.added", tooLarge],
	["file-patch", "patchDigest", "sha256:2"],
	["file-patch", "content.kind", "empty"],
	["file-patch", "content.hunks", null],
	["file-patch", "content.hunks.0.oldStart", 0],
	["file-patch", "content.hunks.0.newStart", 1.5],
	["file-patch", "content.hunks.0.newStart", tooLarge],
	["file-patch", "content.hunks.0.lines.0.kind", "changed"],
	["file-patch", "content.hunks.0.lines.0.text", ""],
	["behavior-change", "entity.kind", "symbol"],
	["behavior-change", "baseText", 0],
	["behavior-change", "proposedText", 0],
	["behavior-change", "origin", "deterministic"],
	["behavior-change", "evidenceIds", [7]],
	["behavior-change", "verification", "passed"],
	["behavior-change", "anchors", [{}]],
	["anchor", "state", "stale"],
	["anchor", "target", "L41"],
	["anchor", "target.side", "both"],
	["anchor", "target.startLine", 0],
	["anchor", "target.endLine", 0],
	["anchor", "target.startLine", 1.5],
	["anchor", "target.startLine", tooLarge],
	["anchor", "target.endLine", tooLarge],
	["anchor", "target.endLine", "44"],
	["review-path", "question", ""],
	["review-path", "stops", {}],
	["review-path", "stops.0.anchor.blob", "x"],
	["review-path", "stops.0.reason", ""],
	["review-path", "origin", "human"],
	["review-path", "edgeIds", [""]],
	["pattern", "ruleVersion", ""],
	["pattern", "manifestDigest", "sha256:4"],
	["pattern", "candidates", [7]],
	["pattern", "matches", [{}]],
	["pattern", "matches.0.occurrences", 0],
	["pattern", "matches.0.occurrences", 1.5],
	["pattern", "matches.0.occurrences", tooLarge],
	["pattern", "exceptions.0.reason", ""],
	["review-mark", "history", {}],
	["review-mark", "history", [{}]],
	["review-mark", "history.0.kind", "approved"],
	["review-mark", "history.0.at", "2026-01-05"],
	["review-mark", "history.0.at", "2026-01-05T10:00:00+02:00"],
	["review-mark", "history.0.batchId", ""],
	["coverage", "scope.kind", "repository"],
	["coverage", "scope.fileId", ""],
	["coverage", "capabilities.syntax.status", "unknown"],
	["coverage", "capabilities.semantics.reason", ""],
	["coverage", "capabilities.framework.reason", ""],
	["snapshot-manifest", "schemaVersion", "one"],
	["snapshot-manifest", "analyzers.0.version", ""],
	["snapshot-manifest", "systems.0.name", 7],
	["snapshot-manifest", "subsystems.0.systemId", ""],
	["snapshot-manifest", "files", [{}]],
	["snapshot-manifest", "unchangedFiles", {}],
	["snapshot-manifest", "unchangedFiles", [{}]],
	["snapshot-manifest", "unchangedFiles.0.fileId", ""],
	["snapshot-manifest", "unchangedFiles.0.path", ""],
	["snapshot-manifest", "unchangedFiles.0.blob", "none"],
	["snapshot-manifest", "unchangedFiles.0.ownerIds", "sub_storage"],
	["snapshot-manifest", "unchangedFiles.0.ownerIds", [""]],
	["snapshot-manifest", "ownership", "codespace"],
	["snapshot-manifest", "ownership.head.source", "guessed"],
	["snapshot-manifest", "ownership.base.problem", ""],
	["snapshot-manifest", "edges.0.kind", "mentions"],
	["snapshot-manifest", "edges.0.status", "guessed"],
	["snapshot-manifest", "edges.0.target.kind", "symbol"],
	["snapshot-manifest", "edges.0.anchors", [{}]],
	["snapshot-manifest", "coverage", [{}]],
	["snapshot-manifest", "evidenceIds", [""]],
	["analyzer-message", "type", "hello"],
	["analyzer-message", "fileId", ""],
	["analyzer-message", "side", "both"],
	["analyzer-message", "index", -1],
	["analyzer-message", "index", 0.5],
	["analyzer-message", "index", tooLarge],
	["analyzer-message", "last", "yes"],
	["analyzer-message", "data", 7],
	["api-error", "code", "teapot"],
	["api-error", "message", ""],
	["api-error", "reason", "forbidden"],
];

test.each(cases)("%s rejects %s as %j", (record, path, value) => {
	expect(validate(record, examples[record]).ok).toBe(true);
	expect(validate(record, withValue(examples[record], path, value)).ok).toBe(false);
});

const [edge] = examples["snapshot-manifest"].edges;
const evidence = {
	id: "ev_race",
	kind: "hypothesis",
	revision: commit,
	source: "managed-job",
	recordedAt: "2026-01-05T10:00:00.5Z",
	summary: "Two workers may cancel the same job.",
	anchors: [],
};
const span = { start: 0, end: 12 };
const diagnostic = {
	type: "diagnostic",
	requestId: "req_1",
	severity: "error",
	message: "No grammar reads this file.",
	file: { fileId: "file_scheduler", side: "new" },
	span,
};

/** The same, for a document no record's example holds. */
const request = { requestId: "req_1" };
const analyze = { type: "analyze", ...request, protocolVersion: 1, base: commit, head: commit };
const file = {
	type: "file",
	...request,
	fileId: "file_scheduler",
	side: "old",
	path: "src/execution/scheduler.ts",
	blob: commit,
	content: "text",
};
const end = { type: "end", ...request, files: 1 };
const producer = { id: "typescript", version: "1.0.0" };
const facts = {
	type: "facts",
	...request,
	fileId: "file_scheduler",
	side: "new",
	producer,
	declarations: [{ name: "schedule", kind: "function", span }],
	references: [{ name: "./executor", kind: "import", span }],
	edges: [{ edge, spans: [span] }],
};
const complete = { type: "complete", ...request, analyzers: [producer] };
const incompatible = {
	code: "incompatible_schema_version",
	message: "This snapshot is from another version.",
	found: "2.0.0",
	supported: "1.0.0",
};
const unresolved = {
	...examples["snapshot-manifest"],
	edges: [{ ...edge, target: { kind: "unresolved", reference: "./missing" } }],
};
const changedStatus = {
	...examples["snapshot-manifest"],
	edges: [{ ...edge, oldStatus: "candidate" }],
};
const root = { ...examples.coverage, scope: { kind: "root", path: "services/api" } };

const otherCases: Array<
	[name: string, record: RecordName, document: unknown, path: string, value: Json]
> = [
	["evidence", "evidence", evidence, "kind", "opinion"],
	["evidence", "evidence", evidence, "revision", "head"],
	["evidence", "evidence", evidence, "source", "laptop"],
	["evidence", "evidence", evidence, "recordedAt", "yesterday"],
	["evidence", "evidence", evidence, "summary", 7],
	["analyze message", "analyzer-message", analyze, "type", "hello"],
	["analyze message", "analyzer-message", analyze, "protocolVersion", 0],
	["analyze message", "analyzer-message", analyze, "protocolVersion", tooLarge],
	["analyze message", "analyzer-message", analyze, "requestId", ""],
	["file message", "analyzer-message", file, "type", "hello"],
	["file message", "analyzer-message", file, "fileId", ""],
	["file message", "analyzer-message", file, "side", "both"],
	["file message", "analyzer-message", file, "path", ""],
	["file message", "analyzer-message", file, "blob", "none"],
	["file message", "analyzer-message", file, "content", "empty"],
	["end message", "analyzer-message", end, "files", -1],
	["end message", "analyzer-message", end, "files", 0.5],
	["end message", "analyzer-message", end, "files", tooLarge],
	["facts message", "analyzer-message", facts, "type", "hello"],
	["facts message", "analyzer-message", facts, "side", "both"],
	["facts message", "analyzer-message", facts, "producer", "typescript"],
	["facts message", "analyzer-message", facts, "declarations.0.name", ""],
	["facts message", "analyzer-message", facts, "declarations.0.kind", "import"],
	["facts message", "analyzer-message", facts, "references.0.name", ""],
	["facts message", "analyzer-message", facts, "references.0.kind", "function"],
	["facts message", "analyzer-message", facts, "edges", [{}]],
	["facts message", "analyzer-message", facts, "edges", [edge ?? null]],
	["facts message", "analyzer-message", facts, "edges.0.spans.0.start", -1],
	["complete message", "analyzer-message", complete, "analyzers", [{}]],
	["diagnostic message", "analyzer-message", diagnostic, "type", "hello"],
	["diagnostic message", "analyzer-message", diagnostic, "severity", "fatal"],
	["diagnostic message", "analyzer-message", diagnostic, "message", ""],
	["diagnostic message", "analyzer-message", diagnostic, "file", "src/a.ts"],
	["diagnostic message", "analyzer-message", diagnostic, "file.side", "both"],
	["diagnostic message", "analyzer-message", diagnostic, "span.start", -1],
	["diagnostic message", "analyzer-message", diagnostic, "span.end", -1],
	["diagnostic message", "analyzer-message", diagnostic, "span.start", tooLarge],
	["diagnostic message", "analyzer-message", diagnostic, "span.end", tooLarge],
	[
		"coverage message",
		"analyzer-message",
		{ type: "coverage", ...request, side: "new", coverage: root },
		"side",
		"both",
	],
	[
		"failed message",
		"analyzer-message",
		{ type: "failed", ...request, message: "It stopped." },
		"message",
		"",
	],
	["unresolved edge", "snapshot-manifest", unresolved, "edges.0.target.kind", "symbol"],
	["unresolved edge", "snapshot-manifest", unresolved, "edges.0.target.reference", ""],
	[
		"edge with a changed status",
		"snapshot-manifest",
		changedStatus,
		"edges.0.oldStatus",
		"guessed",
	],
	["edge with a changed status", "snapshot-manifest", changedStatus, "edges.0.oldStatus", null],
	["coverage of a project root", "coverage", root, "scope.kind", "repository"],
	["coverage of a project root", "coverage", root, "scope.path", 7],
	["incompatible_schema_version api-error", "api-error", incompatible, "code", "teapot"],
	["incompatible_schema_version api-error", "api-error", incompatible, "found", 2],
	["incompatible_schema_version api-error", "api-error", incompatible, "supported", 1],
];

test.each(otherCases)("%s (%s) rejects %j with %s as %j", (_, record, document, path, value) => {
	expect(validate(record, document).ok).toBe(true);
	expect(validate(record, withValue(document, path, value)).ok).toBe(false);
});

const plainError = { code: "not_found", message: "No such review." };

// Every value a schema allows, written out here and never read from the schemas, so a schema
// that loses one fails. The wrong values above only show what a schema refuses.
const allowed: Array<
	[name: string, record: RecordName, document: unknown, path: string, values: Array<Json>]
> = [
	[
		"comparison",
		"comparison",
		examples.comparison,
		"method",
		["merge-base", "provider", "explicit"],
	],
	[
		"comparison",
		"comparison",
		examples.comparison,
		"permissions.base",
		["full", "metadata", "none"],
	],
	[
		"comparison",
		"comparison",
		examples.comparison,
		"permissions.head",
		["full", "metadata", "none"],
	],
	[
		"file-change",
		"file-change",
		examples["file-change"],
		"status",
		["added", "removed", "modified", "renamed"],
	],
	[
		"file-change",
		"file-change",
		examples["file-change"],
		"patch",
		["complete", "truncated", "binary", "inaccessible"],
	],
	["file-change", "file-change", examples["file-change"], "coverage", ["complete", "partial"]],
	["file-change", "file-change", examples["file-change"], "oldPath", [null, "src/old.ts"]],
	["file-change", "file-change", examples["file-change"], "newPath", [null, "src/new.ts"]],
	["file-change", "file-change", examples["file-change"], "oldBlob", [null, commit]],
	["file-change", "file-change", examples["file-change"], "newBlob", [null, commit]],
	["file-change", "file-change", examples["file-change"], "oldMode", [null, "100755"]],
	["file-change", "file-change", examples["file-change"], "newMode", [null, "120000"]],
	[
		"behavior-change",
		"behavior-change",
		examples["behavior-change"],
		"entity.kind",
		["system", "subsystem", "file"],
	],
	[
		"behavior-change",
		"behavior-change",
		examples["behavior-change"],
		"baseText",
		[null, "A cancelled job finishes its step."],
	],
	[
		"behavior-change",
		"behavior-change",
		examples["behavior-change"],
		"proposedText",
		[null, "A cancelled job stops at once."],
	],
	[
		"behavior-change",
		"behavior-change",
		examples["behavior-change"],
		"origin",
		["authored", "model"],
	],
	[
		"behavior-change",
		"behavior-change",
		examples["behavior-change"],
		"verification",
		["verified", "unverified", "failed"],
	],
	["anchor", "anchor", examples.anchor, "state", ["current", "outdated", "obsolete"]],
	["anchor", "anchor", examples.anchor, "target.side", ["old", "new"]],
	[
		"review-path",
		"review-path",
		examples["review-path"],
		"origin",
		["authored", "deterministic", "model"],
	],
	["review-mark", "review-mark", examples["review-mark"], "history.0.kind", ["marked", "unmarked"]],
	[
		"snapshot-manifest",
		"snapshot-manifest",
		examples["snapshot-manifest"],
		"edges.0.kind",
		[
			"imports",
			"calls",
			"implements",
			"extends",
			"publishes",
			"subscribes",
			"http",
			"grpc",
			"reads",
			"writes",
			"configures",
		],
	],
	[
		"snapshot-manifest",
		"snapshot-manifest",
		examples["snapshot-manifest"],
		"edges.0.status",
		["resolved", "unresolved", "candidate"],
	],
	[
		"edge with a changed status",
		"snapshot-manifest",
		changedStatus,
		"edges.0.oldStatus",
		["resolved", "unresolved", "candidate"],
	],
	[
		"snapshot-manifest",
		"snapshot-manifest",
		examples["snapshot-manifest"],
		"ownership.head.source",
		["codespace", "directories"],
	],
	[
		"codespace",
		"codespace",
		examples.codespace,
		"systems.0.subsystems.0.id",
		["a", "7", "Core.queue_2-b"],
	],
	["evidence", "evidence", evidence, "kind", ["check", "rule", "hypothesis"]],
	[
		"evidence",
		"evidence",
		evidence,
		"source",
		["personal-runner", "dedicated-runner", "managed-job", "independent-check"],
	],
	["file message", "analyzer-message", file, "side", ["old", "new"]],
	[
		"file message",
		"analyzer-message",
		file,
		"content",
		["text", "binary", "truncated", "inaccessible"],
	],
	[
		"facts message",
		"analyzer-message",
		facts,
		"declarations.0.kind",
		["function", "class", "type", "value", "module"],
	],
	["facts message", "analyzer-message", facts, "references.0.kind", ["import", "call"]],
	["diagnostic message", "analyzer-message", diagnostic, "severity", ["error", "warning", "info"]],
	[
		"api-error",
		"api-error",
		plainError,
		"code",
		["invalid_request", "unauthenticated", "not_found", "conflict", "cursor_expired"],
	],
	[
		"unavailable api-error",
		"api-error",
		examples["api-error"],
		"reason",
		["restricted", "binary", "missing"],
	],
];

test.each(
	allowed.flatMap(([name, record, document, path, values]) =>
		values.map((value) => ({ name, record, document, path, value })),
	),
)("$name ($record) accepts $path as $value", ({ record, document, path, value }) => {
	expect(validate(record, withValue(document, path, value))).toEqual({
		ok: true,
		value: withValue(document, path, value),
	});
});

test("an object ID is 40 or 64 hex characters", () => {
	expect(validate("comparison", { ...examples.comparison, head: "c".repeat(64) }).ok).toBe(true);
});
