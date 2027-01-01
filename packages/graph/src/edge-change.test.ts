import type { Anchor, Coverage, DependencyEdge } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { changedEdges, isAtUnchangedLimit, UNCHANGED_LIMIT } from "./edge-change";
import type { EdgeChange } from "./edge-change";
import { edge, fileChange } from "./test-support";

type Side = "old" | "new";

const anchorOn = (side: Side): Anchor => ({
	comparisonId: "cmp_1",
	fileId: "file_a",
	blob: "1".repeat(40),
	state: "current",
	target: { kind: "lines", side, startLine: 1, endLine: 1, contextDigest: "sha256:0" },
});
const wholeFile: Anchor = { ...anchorOn("new"), target: { kind: "file" } };

const available = { status: "available" } as const;
const coverageOf = (
	scope: Coverage["scope"],
	semantics: Coverage["capabilities"]["semantics"],
): Coverage => ({
	scope,
	capabilities: {
		repository: available,
		syntax: available,
		semantics,
		framework: available,
		verification: available,
	},
});
const inFile = { kind: "file", fileId: "file_a" } as const;
const analyzed = [coverageOf(inFile, available)];
const partly = [coverageOf(inFile, { status: "partial", reason: "Base: It can't be parsed." })];

const changeOf = (
	sides: Array<Side>,
	fields: Partial<DependencyEdge> = {},
	coverage = analyzed,
	status: "added" | "modified" = "modified",
) =>
	changedEdges({
		edges: [{ ...edge("edge_1", "file_a", "file_b"), ...fields, anchors: sides.map(anchorOn) }],
		files: [{ ...fileChange("file_a", "a.ts", []), status }],
		coverage,
	})[0]?.change;

test.each<[Array<Side>, Partial<DependencyEdge>, EdgeChange]>([
	[[], {}, "unstated"],
	[[], { oldStatus: "candidate" }, "evidence-changed"],
	[["old"], {}, "removed"],
	[["old"], { status: "candidate" }, "removed"],
	[["old"], { status: "unresolved" }, "head-unknown"],
	[["old"], { status: "unresolved", oldStatus: "resolved" }, "head-unknown"],
	[["old"], { oldStatus: "candidate" }, "evidence-changed"],
	[["old", "new"], {}, "kept"],
	[["old", "new"], { status: "unresolved" }, "kept"],
	[["old", "new"], { oldStatus: "candidate" }, "evidence-changed"],
	[["new"], {}, "added"],
	[["new"], { status: "unresolved" }, "added"],
	[["new"], { oldStatus: "candidate" }, "evidence-changed"],
])("an edge on the sides %j with %j is %s", (sides, fields, expected) => {
	expect(changeOf(sides, fields)).toBe(expected);
});

test("an edge on the head alone is added only where the base can't have had it unseen", () => {
	const root = [coverageOf({ kind: "root", path: "." }, available)];
	expect(changeOf(["new"], {}, partly)).toBe("base-unknown");
	// A root's record says nothing of one file.
	expect(changeOf(["new"], {}, root)).toBe("base-unknown");
	expect(changeOf(["new"], {}, partly, "added")).toBe("added");
});

test("an anchor on a whole file names no side", () => {
	const given = { ...edge("edge_1", "file_a", "file_b"), anchors: [wholeFile] };
	expect(changedEdges({ edges: [given], files: [], coverage: analyzed })[0]?.change).toBe(
		"unstated",
	);
});

/** As many links between unchanged files as asked. */
const between = (count: number) =>
	Array.from({ length: count }, (_, index) => edge(`edge_${index}`, "one", "other"));

test("a review is at its limit by its links between unchanged files alone", () => {
	const files = [fileChange("changed", "changed.ts", [])];
	const touching = [edge("out", "changed", "one"), edge("in", "one", "changed")];
	const below = between(UNCHANGED_LIMIT - 1);
	const unresolved = {
		...edge("lost", "one", "other"),
		target: { kind: "unresolved" as const, reference: "./lost" },
	};

	expect(isAtUnchangedLimit({ files, edges: [...below, ...touching] })).toBe(false);
	expect(isAtUnchangedLimit({ files, edges: between(UNCHANGED_LIMIT) })).toBe(true);
	expect(isAtUnchangedLimit({ files, edges: [...below, unresolved] })).toBe(true);
});
