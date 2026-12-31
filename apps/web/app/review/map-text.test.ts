import type { ReviewEdge } from "@mergemap/graph";
import { edgesAt, layoutTerrain } from "@mergemap/terrain";
import type { TerrainPoint } from "@mergemap/terrain";
import { expect, test } from "vitest";

import { connectionText, fileNames, pointText, undrawnConnections } from "./map-text";
import { madeUpReview } from "./test-support";

const { manifest } = madeUpReview();

const edge = (
	id: string,
	target: ReviewEdge["target"],
	fields: Partial<ReviewEdge> = {},
): ReviewEdge => ({
	id,
	kind: "imports",
	sourceFileId: "file_a",
	target,
	status: "resolved",
	producer: { id: "typescript", version: "0.1.0" },
	anchors: [],
	change: "kept",
	...fields,
});

test("a file goes by its own name, and by its path when two share a name", () => {
	const [first, ...others] = manifest.files;
	const files = [
		...others,
		...["one/index.ts", "two/index.ts", "two/only.ts"].map((newPath) => ({
			...first!,
			fileId: newPath,
			newPath,
		})),
	];
	expect([...fileNames({ files, unchangedFiles: manifest.unchangedFiles }).values()]).toEqual([
		"s.ts",
		"gone.ts",
		"one/index.ts",
		"two/index.ts",
		"only.ts",
		"same.ts",
	]);
});

const ids = (count: number, name: string) =>
	Array.from({ length: count }, (_, index) => `${name}_${index}`);

test.each<[TerrainPoint["kind"], number, number, string | undefined]>([
	["system", 0, 0, "no changed files"],
	["system", 1, 0, "1 file"],
	["subsystem", 5, 0, "5 files"],
	["subsystem", 3, 2, "5 files, 2 tests hidden"],
	["system", 0, 1, "1 file, 1 test hidden"],
	["group", 1, 0, "1 more file"],
	["group", 130, 0, "130 more files"],
	["group", 2, 1, "3 more files, 1 test hidden"],
	["file", 1, 0, undefined],
])("the label of a %s with %i files and %i hidden says %s", (kind, shown, hidden, detail) => {
	const point = { kind, fileIds: ids(shown, "file"), hiddenFileIds: ids(hidden, "test") };
	expect(pointText(point, "Name")).toEqual({ name: "Name", detail });
});

test.each<[ReviewEdge["change"], ReviewEdge["status"], string]>([
	["kept", "resolved", "a.ts imports b.ts"],
	["unstated", "resolved", "a.ts imports b.ts"],
	["unstated", "candidate", "a.ts imports b.ts (not confirmed)"],
	["added", "resolved", "a.ts imports b.ts (added)"],
	["added", "candidate", "a.ts imports b.ts (added, not confirmed)"],
	["removed", "resolved", "a.ts imports b.ts (removed)"],
	["evidence-changed", "candidate", "a.ts imports b.ts (evidence changed, not confirmed)"],
	["head-unknown", "unresolved", "a.ts imports b.ts (unknown on the head)"],
	["base-unknown", "resolved", "a.ts imports b.ts (may be on the base too)"],
])("a connection that's %s and %s reads: %s", (change, status, sentence) => {
	expect(connectionText({ kind: "imports", change, status }, "a.ts", "b.ts")).toBe(sentence);
});

test("each connection the map can't draw is one sentence, from its source to its target", () => {
	const input = {
		...manifest,
		files: [...manifest.files, { ...manifest.files[0]!, fileId: "file_b", newPath: "src/b.ts" }],
		edges: [
			edge("inside", { kind: "file", fileId: "file_b" }, { kind: "writes" }),
			edge(
				"back",
				{ kind: "file", fileId: "file_a" },
				{ sourceFileId: "file_b", status: "candidate" },
			),
			edge("nowhere", { kind: "file", fileId: "file_other" }, { kind: "http" }),
			edge("unknown", { kind: "unresolved", reference: "./missing" }, { status: "unresolved" }),
			edge("drawn", { kind: "file", fileId: "file_same" }),
		],
	};
	const edges = edgesAt(layoutTerrain(input), input.edges, "system");
	expect(edges.edges).toHaveLength(1);
	expect(undrawnConnections(edges, fileNames(input))).toEqual([
		{
			reason: "Inside one point of the map",
			connections: [
				{ id: "back", sentence: "b.ts imports a.ts (not confirmed)" },
				{ id: "inside", sentence: "a.ts writes to b.ts" },
			],
		},
		{
			reason: "To or from a file with no place on the map",
			connections: [{ id: "nowhere", sentence: "a.ts sends HTTP requests to file_other" }],
		},
		{
			reason: "To something that wasn't found",
			connections: [{ id: "unknown", sentence: "a.ts imports ./missing" }],
		},
	]);
	const added = edge("tested", { kind: "file", fileId: "file_a" }, { change: "added" });
	const lost = edge("lost", { kind: "unresolved", reference: "vue" }, { change: "head-unknown" });
	const none = {
		internal: [],
		unplaced: [],
		unresolved: [{ ...lost, status: "unresolved" as const }],
	};
	expect(undrawnConnections(none, fileNames(input), [added])).toEqual([
		{
			reason: "To something that wasn't found",
			connections: [{ id: "lost", sentence: "a.ts imports vue (unknown on the head)" }],
		},
		{
			reason: "With a test file, which the map hides",
			connections: [{ id: "tested", sentence: "a.ts imports a.ts (added)" }],
		},
	]);
});

test("a map that draws every connection lists none", () => {
	expect(undrawnConnections({ internal: [], unplaced: [], unresolved: [] }, new Map())).toEqual([]);
});
