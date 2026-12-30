import { expect, test } from "vitest";

import { layoutTerrain } from "./layout";
import { edgesAt, pointsAt } from "./scene";
import { edge, fileChange, reviewOf, unchangedFile } from "./test-support";
import type { WorldPoint } from "./types";

const review = reviewOf([2, 30], [0, 0, 1]);
const input = {
	...review,
	files: [
		...review.files,
		fileChange("shared", "src/shared.ts", ["a0", "a1"]),
		fileChange("notes", "notes.txt", []),
	],
	unchangedFiles: [
		unchangedFile("still", ["b0"]),
		unchangedFile("half", ["a0", "a1"]),
		unchangedFile("adrift", []),
	],
};
const layout = layoutTerrain(input);
const levels = ["system", "subsystem", "file"] as const;
const anchorOf = (id: string) => layout.regions.find((region) => region.id === id)?.anchor;
const placeOf = (id: string) => layout.files.find(({ fileId }) => fileId === id)?.position;

test("each changed file is in exactly one point at every level, with any file selected", () => {
	const all = input.files.map(({ fileId }) => fileId).sort();
	for (const level of levels) {
		for (const selected of [undefined, "a1-07", "a1-00", "notes", "unknown"]) {
			const points = pointsAt(layout, level, selected);
			expect(points.flatMap(({ fileIds }) => fileIds).sort()).toEqual(all);
		}
	}
});

const holderOf = (level: (typeof levels)[number]) =>
	pointsAt(layout, level).find(({ fileIds }) => fileIds.includes("shared"));

test("a file with two owners in one system belongs to the system, and to neither subsystem", () => {
	expect(holderOf("system")).toMatchObject({ kind: "system", id: "a" });
	expect(holderOf("subsystem")).toMatchObject({ kind: "file", id: "shared" });
	expect(holderOf("subsystem")).not.toHaveProperty("subsystemId");
});

test("an empty subsystem has a point with no file", () => {
	expect(pointsAt(layout, "subsystem").find(({ id }) => id === "b0")).toEqual({
		kind: "subsystem",
		id: "b0",
		position: anchorOf("b0"),
		fileIds: [],
	});
});

test("an edge to an unchanged file ends at its owner and still names the file", () => {
	const [subsystem] = edgesAt(layout, [edge("a0-00", "still")], "file").edges;
	expect(subsystem).toMatchObject({ target: { kind: "file", id: "still" } });
	expect(subsystem?.curve[3]).toEqual(anchorOf("b0"));

	// Two subsystems of one system own this one, so the system stands for it.
	const [system] = edgesAt(layout, [edge("b2-00", "half")], "file").edges;
	expect(system?.curve[3]).toEqual(anchorOf("a"));
});

test("every edge is drawn, internal, unplaced or unresolved", () => {
	const edges = [
		edge("a0-00", "b2-00"),
		edge("a1-03", "a1-04"),
		edge("a0-00", "adrift"),
		edge("a0-00", "unknown"),
		edge("a0-01", "nothing", { target: { kind: "unresolved", reference: "./missing" } }),
	];
	const { edges: drawn, internal, unplaced, unresolved } = edgesAt(layout, edges, "file");

	expect(drawn.map(({ target }) => target.id)).toEqual(["b2-00"]);
	expect(internal.map(({ target }) => target.id)).toEqual(["a1-04"]);
	expect(unplaced.map(({ target }) => target.id)).toEqual(["adrift", "unknown"]);
	expect(unresolved).toEqual([edges[4]]);
});

test("an edge is drawn between two places in one column, and in one row", () => {
	const grid = layoutTerrain(reviewOf([1, 1, 1, 1]));
	const edges = [edge("a0-00", "a1-00"), edge("a0-00", "a2-00")];
	const { edges: drawn, internal } = edgesAt(grid, edges, "subsystem");
	const [row, column] = drawn.map(({ curve: [from, , , to] }) => ({ from, to }));

	expect(internal).toEqual([]);
	expect(row?.from.z).toBe(row?.to.z);
	expect(column?.from.x).toBe(column?.to.x);
});

test("a member's edge ends at its group, and at the member once it's selected", () => {
	const edges = [edge("b2-00", "a1-07")];
	const group = layout.groups[0]?.position;

	expect(edgesAt(layout, edges, "file").edges[0]?.curve[3]).toEqual(group);
	const selected = edgesAt(layout, edges, "file", "a1-07").edges[0]?.curve[3];
	expect(selected).toEqual(placeOf("a1-07"));
	expect(selected).not.toEqual(group);
});

test("two files that import each other have curves that bow to opposite sides", () => {
	const { edges } = edgesAt(layout, [edge("a1-00", "b2-00"), edge("b2-00", "a1-00")], "file");
	const bows = edges.map(({ curve: [from, first, second, to] }) => {
		const x = (first.x + second.x - from.x - to.x) / 2;
		const z = (first.z + second.z - from.z - to.z) / 2;
		// A bow is square to the line between the ends.
		expect(x * (to.x - from.x) + z * (to.z - from.z)).toBeCloseTo(0, 6);
		return { x, z };
	});

	expect(bows).toHaveLength(2);
	expect(Math.hypot(bows[0]?.x ?? 0, bows[0]?.z ?? 0)).toBeGreaterThan(1);
	expect(bows[0]?.x).toBeCloseTo(-(bows[1]?.x ?? 0), 6);
	expect(bows[0]?.z).toBeCloseTo(-(bows[1]?.z ?? 0), 6);
});

test("a file's point and a group's name the subsystem that owns them", () => {
	const points = pointsAt(layout, "file");

	expect(points.find(({ id }) => id === "a0-01")).toMatchObject({
		kind: "file",
		subsystemId: "a0",
	});
	expect(points.find(({ kind }) => kind === "group")).toMatchObject({ subsystemId: "a1" });
});

test("a curve rises above both ends, and its control points lie between them", () => {
	const grid = layoutTerrain(reviewOf([1, 1, 1, 1]));
	const edges = [edge("a0-00", "a1-00"), edge("a0-00", "a2-00"), edge("a3-00", "a0-00")];
	const { edges: drawn } = edgesAt(grid, edges, "file");

	expect(drawn).toHaveLength(3);
	for (const { curve } of drawn) {
		const [from, first, second, to] = curve;
		const along = ({ x, z }: WorldPoint): number =>
			((x - from.x) * (to.x - from.x) + (z - from.z) * (to.z - from.z)) /
			((to.x - from.x) ** 2 + (to.z - from.z) ** 2);
		expect(first.y).toBeGreaterThan(from.y);
		expect(second.y).toBeGreaterThan(to.y);
		expect(along(first)).toBeGreaterThan(0);
		expect(along(second)).toBeGreaterThan(along(first));
		expect(along(second)).toBeLessThan(1);
	}
});
