import { expect, test } from "vitest";

import { layoutTerrain } from "./layout";
import { edgesAt, pointsAt, visibleOwner } from "./scene";
import type { EdgeCurve } from "./scene";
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
		hiddenFileIds: [],
	});
});

test("a hidden file leaves every point's shown files, and moves no point", () => {
	const hidden = new Set(["a1-07", "a0-00", "shared", "notes", "still"]);
	for (const level of levels) {
		for (const selected of [undefined, "a1-07", "a1-08"]) {
			const all = pointsAt(layout, level, selected);
			const points = pointsAt(layout, level, selected, hidden);
			const shown = input.files.map(({ fileId }) => fileId).filter((id) => !hidden.has(id));
			expect(points.flatMap(({ fileIds }) => fileIds).sort()).toEqual(shown.sort());
			for (const { kind, id, position, hiddenFileIds } of points) {
				expect(all.find((point) => point.kind === kind && point.id === id)?.position).toEqual(
					position,
				);
				expect(hiddenFileIds.every((fileId) => hidden.has(fileId))).toBe(true);
			}
		}
	}
	// A hidden file that's selected stays counted in its group, and gets no point of its own.
	const group = pointsAt(layout, "file", "a1-07", hidden).find(({ kind }) => kind === "group");
	expect(group?.hiddenFileIds).toEqual(["a1-07"]);
});

const idsAt = (level: "system" | "subsystem", ...hidden: Array<string>) =>
	pointsAt(layout, level, undefined, new Set(hidden)).map(({ id }) => id);

test("an area goes away when all it owns is hidden, and an empty one stays", () => {
	// `b0` owns one unchanged file, `b1` owns none, and `b2` one changed file.
	expect(idsAt("subsystem", "still", "b2-00")).not.toContain("b0");
	expect(idsAt("subsystem", "still", "b2-00")).not.toContain("b2");
	expect(idsAt("subsystem", "still", "b2-00")).toContain("b1");
	expect(idsAt("system", "b2-00")).toContain("b");
	expect(idsAt("system", "still", "b2-00")).not.toContain("b");
});

test("a hidden file's closest area on the map is its subsystem, and then its system", () => {
	expect(visibleOwner(layout, "a0-00", new Set(["a0-00"]))).toBe("a0");
	expect(visibleOwner(layout, "a0-00", new Set(["a0-00", "a0-01"]))).toBe("a");
	expect(visibleOwner(layout, "still", new Set(["still", "b2-00"]))).toBeUndefined();
	expect(visibleOwner(layout, "notes", new Set(["notes"]))).toBeUndefined();
});

/** How far a curve bows to its side, for each unit between its ends. */
const bowOf = ([from, first, , to]: EdgeCurve): number => {
	const [x, z] = [to.x - from.x, to.z - from.z];
	return ((first.z - from.z) * x - (first.x - from.x) * z) / (x * x + z * z);
};

const close = (values: Array<number>) => values.map((value) => Number(value.toFixed(6)));

test("each kind of edge between the same two places has a curve of its own", () => {
	const kinds = [
		"imports",
		"calls",
		"implements",
		"extends",
		"publishes",
		"subscribes",
		"http",
		"grpc",
	] as const;
	const bows = (count: number) =>
		edgesAt(
			layout,
			kinds.slice(0, count).map((kind) => edge("a0-00", "b2-00", { kind, id: kind })),
			"file",
		).edges.map(({ curve }) => bowOf(curve));
	expect(close(bows(1))).toEqual([0.1]);
	expect(close(bows(3)).sort()).toEqual([0.1, 0.18, 0.26]);
	// More than five share the room that five have.
	const many = close(bows(8)).sort();
	expect(new Set(many).size).toBe(8);
	expect(many[0]).toBe(0.1);
	expect(many.at(-1)).toBe(0.42);
});

test("edges that look alike between the same two places share a curve", () => {
	const given = ["a1-03", "a1-04", "a1-05"].map((id) => edge("b2-00", id));
	const { edges } = edgesAt(layout, given, "file");
	expect(edges).toHaveLength(3);
	expect(new Set(edges.map(({ curve }) => bowOf(curve))).size).toBe(1);
	const apart = edgesAt(layout, [...given, edge("b2-00", "a1-06", { change: "added" })], "file");
	expect(new Set(apart.edges.map(({ curve }) => bowOf(curve).toFixed(6))).size).toBe(2);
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
