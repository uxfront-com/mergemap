import type { DependencyEdge } from "@mergemap/contracts";
import { edgesAt, layoutTerrain } from "@mergemap/terrain";
import type { TerrainPoint } from "@mergemap/terrain";
import { expect, test } from "vitest";

import { fileNames, pointText, undrawnConnections } from "./map-text";
import { madeUpReview } from "./test-support";

const { manifest } = madeUpReview();

const edge = (
	id: string,
	target: DependencyEdge["target"],
	fields: Partial<DependencyEdge> = {},
): DependencyEdge => ({
	id,
	kind: "imports",
	sourceFileId: "file_a",
	target,
	status: "resolved",
	producer: { id: "typescript", version: "0.1.0" },
	anchors: [],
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

test.each<[TerrainPoint["kind"], number, string | undefined]>([
	["system", 0, "no changed files"],
	["system", 1, "1 file"],
	["subsystem", 5, "5 files"],
	["group", 1, "1 more file"],
	["group", 130, "130 more files"],
	["file", 1, undefined],
])("the label of a %s with %i files says %s", (kind, count, detail) => {
	const fileIds = Array.from({ length: count }, (_, index) => `file_${index}`);
	const point = { kind, id: "id", position: { x: 0, y: 0, z: 0 }, fileIds };
	expect(pointText(point, "Name")).toEqual({ name: "Name", detail });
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
});

test("a map that draws every connection lists none", () => {
	expect(undrawnConnections({ internal: [], unplaced: [], unresolved: [] }, new Map())).toEqual([]);
});
