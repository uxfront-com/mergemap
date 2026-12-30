import { expect, test } from "vitest";

import { examples, without } from "./test-support";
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

// What every other shape requires: the fields the 7 records need beyond the contract table, and
// the 4 records and shared shapes the table has no row for.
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
	{ record: "file-change", of: "file-change", document: examples["file-change"], paths: ["patch"] },
	{
		record: "behavior-change",
		of: "behavior-change",
		document: examples["behavior-change"],
		paths: ["id", "anchors", "entity.kind", "entity.id"],
	},
	{ record: "anchor", of: "anchor", document: examples.anchor, paths: ["state", "target.kind"] },
	{ record: "review-path", of: "review-path", document: examples["review-path"], paths: ["id"] },
	{ record: "pattern", of: "pattern", document: examples.pattern, paths: ["id"] },
	{
		record: "review-mark",
		of: "review-mark",
		document: examples["review-mark"],
		paths: ["history.0.kind", "history.0.operationId", "history.0.actorId", "history.0.at"],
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
		of: "source message",
		document: examples["analyzer-message"],
		paths: ["type", "requestId", "revision", "path", "blob", "index", "last", "data"],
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
		document: { type: "facts", ...request, edges: [edge] },
		paths: ["type", "requestId", "edges"],
	},
	{
		record: "analyzer-message",
		of: "diagnostic message",
		document: {
			type: "diagnostic",
			...request,
			severity: "warning",
			message: "The index is for another revision.",
			path: "src/execution/scheduler.ts",
			span: { start: 0, end: 12 },
		},
		paths: ["type", "requestId", "severity", "message", "span.start", "span.end"],
	},
	{
		record: "analyzer-message",
		of: "coverage message",
		document: { type: "coverage", ...request, coverage: examples.coverage },
		paths: ["type", "requestId", "coverage"],
	},
	{
		record: "analyzer-message",
		of: "complete message",
		document: { type: "complete", ...request },
		paths: ["type", "requestId"],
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

test("a review mark and its events take a batch ID, and need none", () => {
	const mark = examples["review-mark"];
	expect(validate("review-mark", { ...mark, batchId: "batch_1" }).ok).toBe(true);
	expect(validate("review-mark", without(mark, "history.0.batchId")).ok).toBe(true);
});
