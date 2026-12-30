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
	["behavior-change", "entity.kind", "symbol"],
	["behavior-change", "baseText", 0],
	["behavior-change", "proposedText", null],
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
	["snapshot-manifest", "edges.0.kind", "mentions"],
	["snapshot-manifest", "edges.0.status", "guessed"],
	["snapshot-manifest", "edges.0.target.kind", "symbol"],
	["snapshot-manifest", "edges.0.anchors", [{}]],
	["snapshot-manifest", "coverage", [{}]],
	["snapshot-manifest", "evidenceIds", [""]],
	["analyzer-message", "type", "hello"],
	["analyzer-message", "path", ""],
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
const diagnostic = {
	type: "diagnostic",
	requestId: "req_1",
	severity: "error",
	message: "No grammar reads this file.",
	path: "src/execution/scheduler.ts",
	span: { start: 0, end: 12 },
};

/** The same, for a document no record's example holds. */
const request = { requestId: "req_1" };
const analyze = { type: "analyze", ...request, protocolVersion: 1, base: commit, head: commit };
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
	[
		"facts message",
		"analyzer-message",
		{ type: "facts", ...request, edges: [edge] },
		"type",
		"hello",
	],
	[
		"facts message",
		"analyzer-message",
		{ type: "facts", ...request, edges: [edge] },
		"edges",
		[{}],
	],
	["diagnostic message", "analyzer-message", diagnostic, "type", "hello"],
	["diagnostic message", "analyzer-message", diagnostic, "severity", "fatal"],
	["diagnostic message", "analyzer-message", diagnostic, "message", ""],
	["diagnostic message", "analyzer-message", diagnostic, "path", ""],
	["diagnostic message", "analyzer-message", diagnostic, "span.start", -1],
	["diagnostic message", "analyzer-message", diagnostic, "span.end", -1],
	["diagnostic message", "analyzer-message", diagnostic, "span.start", tooLarge],
	["diagnostic message", "analyzer-message", diagnostic, "span.end", tooLarge],
	[
		"coverage message",
		"analyzer-message",
		{ type: "coverage", ...request, coverage: root },
		"type",
		"hello",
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

test("the three kinds of evidence stay distinct", () => {
	for (const kind of ["check", "rule", "hypothesis"]) {
		expect(validate("evidence", { ...evidence, kind }).ok).toBe(true);
	}
});

test("a file change takes null for a side it has no value for", () => {
	const added = {
		...examples["file-change"],
		status: "added",
		oldPath: null,
		oldBlob: null,
		oldMode: null,
	};
	expect(validate("file-change", added).ok).toBe(true);
});

test("an object ID is 40 or 64 hex characters", () => {
	expect(validate("comparison", { ...examples.comparison, head: "c".repeat(64) }).ok).toBe(true);
});
