import { InconsistentTopologyError } from "@mergemap/graph";
import { expect, test } from "vitest";

import { onTerrain } from "./field";
import { layoutTerrain } from "./layout";
import type { TerrainInput } from "./layout";
import { pointsAt } from "./scene";
import {
	edge,
	fileChange,
	inAnotherOrder,
	isInside,
	localMaxima,
	outlineOf,
	reviewOf,
	unchangedFile,
} from "./test-support";

const levels = ["system", "subsystem", "file"] as const;

/** The file at the summit of the first subsystem, in both orders of the input. */
function summits(input: TerrainInput): Array<string | undefined> {
	return [input, inAnotherOrder(input)].map((review) => {
		const { regions, files } = layoutTerrain(review);
		const anchor = regions.find(({ id }) => id === "a0")?.anchor;
		return files.find(({ position }) => position.x === anchor?.x && position.z === anchor?.z)
			?.fileId;
	});
}

test.each([[[5, 5]], [[1, 9]]])(
	"T7: ten files split %j stand on ten tops at every level",
	(split) => {
		const layout = layoutTerrain(reviewOf(split));
		const before = structuredClone(layout);

		for (const level of levels) {
			pointsAt(layout, level);
			const places = new Set(layout.files.map(({ position }) => JSON.stringify(position)));
			expect(places.size).toBe(10);
		}
		expect(layout).toEqual(before);
		const peaks = layout.regions.filter(({ kind }) => kind === "subsystem");
		const tops = localMaxima(layout);
		expect(peaks).toHaveLength(2);
		expect(tops).toHaveLength(10);
		expect(tops).toEqual(expect.arrayContaining(layout.files.map(({ position }) => position)));
		expect(tops).toEqual(expect.arrayContaining(peaks.map(({ anchor }) => anchor)));
	},
);

test("every number of single files gives as many tops, beside the highest neighbors", () => {
	const counts = Array.from({ length: 24 }, (_, index) => [index + 1, 24]).flat();
	const layout = layoutTerrain(reviewOf(counts, [24]));
	const tops = new Set(localMaxima(layout).map((top) => JSON.stringify(top)));

	expect(layout.groups).toEqual([]);
	expect(tops).toEqual(new Set(layout.files.map(({ position }) => JSON.stringify(position))));
});

test("T14: the file with the most changed neighbors is at the summit", () => {
	const review = reviewOf([4, 1]);
	const edges = [
		edge("a0-02", "a0-00"),
		edge("a1-00", "a0-02", { status: "candidate" }),
		// None of these is another changed neighbor of a0-01.
		edge("a0-01", "a0-03"),
		edge("a0-03", "a0-01", { kind: "calls" }),
		edge("a0-01", "a0-01"),
		edge("a0-01", "a0-00", { status: "unresolved" }),
		edge("a0-01", "still"),
	];
	const input = {
		...review,
		edges,
		unchangedFiles: [unchangedFile("still", ["a1"])],
		changedLines: { "a0-01": 900 },
	};

	expect(summits(input)).toEqual(["a0-02", "a0-02"]);
});

test("T14: between files with as many neighbors, the one with more changed lines is", () => {
	const review = reviewOf([4]);

	expect(summits({ ...review, changedLines: { "a0-01": 7, "a0-02": 30 } })).toEqual([
		"a0-02",
		"a0-02",
	]);
	expect(summits({ ...review, changedLines: { "a0-03": 1 } })).toEqual(["a0-03", "a0-03"]);
});

test("T14: between files with as many lines, the first by path and then by ID is", () => {
	const review = reviewOf([0]);
	const removed = { ...fileChange("z", "src/a.ts", ["a0"]), newPath: null };
	const others = [fileChange("b", "src/c.ts", ["a0"]), fileChange("c", "src/b.ts", ["a0"])];
	const samePath = fileChange("y", "src/a.ts", ["a0"]);

	expect(summits({ ...review, files: others })).toEqual(["c", "c"]);
	expect(summits({ ...review, files: [...others, removed] })).toEqual(["z", "z"]);
	expect(summits({ ...review, files: [...others, removed, samePath] })).toEqual(["y", "y"]);
});

test("Accounted for: files with several owners or none, and a subsystem with no file", () => {
	const review = reviewOf([1, 0], [0]);
	const files = [
		...review.files,
		fileChange("shared", "src/shared.ts", ["a1", "b0"]),
		fileChange("notes", "notes.txt", []),
	];
	const layout = layoutTerrain({ ...review, files });

	expect(layout.files.map(({ fileId, state }) => [fileId, state])).toEqual([
		["a0-00", "single"],
		["notes", "none"],
		["shared", "several"],
	]);
	expect(layout.totals).toMatchObject({ files: files.length, single: 1, several: 1, none: 1 });
	expect(layout.regions.map(({ id, state }) => [id, state])).toEqual([
		["a", "touched"],
		["a0", "touched"],
		["a1", "empty"],
		["b", "empty"],
		["b0", "empty"],
	]);
	// The two files stand apart, on flat ground, in the world and in no region.
	const [, notes, shared] = layout.files.map(({ position }) => position);
	expect((shared?.x ?? 0) - (notes?.x ?? 0)).toBeGreaterThan(10);
	for (const place of [notes, shared]) {
		expect(place).toMatchObject({ y: 0 });
		const ground = { x: place?.x ?? 0, y: place?.z ?? 0 };
		expect(ground.x).toBeGreaterThan(0);
		expect(ground.x).toBeLessThan(layout.extent.width);
		expect(ground.y).toBeLessThan(layout.extent.depth);
		expect(layout.regions.some(({ border }) => isInside(outlineOf(border), ground))).toBe(false);
	}
	const empty = layout.regions.find(({ id }) => id === "a1");
	expect(
		isInside(outlineOf(empty?.border ?? new Float32Array()), {
			x: empty?.anchor.x ?? 0,
			y: empty?.anchor.z ?? 0,
		}),
	).toBe(true);
	expect(localMaxima(layout)).toHaveLength(1);
});

test("a subsystem of 24 files shows each, and one of 25 groups all but its summit", () => {
	expect(layoutTerrain(reviewOf([24])).groups).toEqual([]);
	const { groups, files } = layoutTerrain(reviewOf([25]));

	expect(groups.map(({ subsystemId, fileIds }) => [subsystemId, fileIds.length])).toEqual([
		["a0", 24],
	]);
	expect(groups[0]?.fileIds).not.toContain("a0-00");
	expect(new Set(files.map(({ position }) => `${position.x} ${position.z}`)).size).toBe(25);
});

const bordersOf = (input: TerrainInput) =>
	layoutTerrain(input).regions.map(({ id, border }) => ({ id, border }));

test("a subsystem with more changed files has the higher peak, up to a limit", () => {
	const { regions } = layoutTerrain(reviewOf([1, 2, 5, 100, 200]));
	const [one = 0, two = 0, five = 0, hundred = 0, more = 0] = regions
		.slice(1)
		.map(({ anchor }) => anchor.y);

	expect(one).toBeGreaterThan(0);
	expect(two).toBeGreaterThan(one);
	expect(five).toBeGreaterThan(two);
	expect(hundred).toBeGreaterThan(five);
	expect(more).toBe(hundred);
});

test("unchanged files in another order give the same layout", () => {
	const unchangedFiles = ["still", "calm"].map((id) => unchangedFile(id, ["a0"]));
	const input = { ...reviewOf([2]), unchangedFiles };

	expect(layoutTerrain(inAnotherOrder(input))).toEqual(layoutTerrain(input));
});

test("a commit that touches another subsystem moves no border", () => {
	expect(bordersOf(reviewOf([3, 0], [1]))).toEqual(bordersOf(reviewOf([3, 30], [0])));
});

test("each subsystem's border is inside its system's, for any number of subsystems", () => {
	for (let count = 1; count <= 12; count += 1) {
		const { regions } = layoutTerrain(
			reviewOf(
				Array.from({ length: count }, () => 0),
				[0],
				[0, 0, 0, 0, 0],
			),
		);
		const borders = new Map(regions.map(({ id, border }) => [id, outlineOf(border)]));
		for (const { id, systemId, kind } of regions) {
			if (kind === "subsystem") {
				const parent = borders.get(systemId) ?? [];
				expect(borders.get(id)?.every((point) => isInside(parent, point))).toBe(true);
			}
		}
	}
});

test("a review with no topology, or with nothing in it, still has a map", () => {
	const nothing = layoutTerrain(reviewOf());
	expect(nothing).toMatchObject({ regions: [], files: [], groups: [], contours: [] });
	expect(nothing.extent.width).toBeGreaterThan(0);

	const unmapped = layoutTerrain({ ...reviewOf(), files: [fileChange("notes", "notes.txt", [])] });
	expect(unmapped.files).toMatchObject([{ fileId: "notes", state: "none" }]);
	expect(layoutTerrain(reviewOf([])).regions).toMatchObject([{ id: "a", state: "empty" }]);
});

test("a file ID that is also a name on Object.prototype has no lines of its own", () => {
	const files = ["constructor", "z"].map((id) => fileChange(id, `src/${id}.ts`, ["a0"]));

	expect(summits({ ...reviewOf([0]), files, changedLines: { z: 1 } })).toEqual(["z", "z"]);
});

test("an owner that no record defines is refused, for a changed and an unchanged file", () => {
	const review = reviewOf([1]);

	expect(() =>
		layoutTerrain({ ...review, files: [fileChange("lost", "lost.ts", ["nowhere"])] }),
	).toThrow(InconsistentTopologyError);
	expect(() =>
		layoutTerrain({ ...review, unchangedFiles: [unchangedFile("lost", ["nowhere"])] }),
	).toThrow(InconsistentTopologyError);
});

const anchorsOf = (counts: Array<number>) =>
	new Map(layoutTerrain(reviewOf(counts)).regions.map(({ id, anchor }) => [id, anchor]));

test("a system's anchor is its highest peak, and the first by ID among equals", () => {
	const one = anchorsOf([1, 5, 2]);
	const tied = anchorsOf([1, 5, 5]);

	expect(one.get("a")).toEqual(one.get("a1"));
	expect(tied.get("a")).toEqual(tied.get("a1"));
	expect(tied.get("a1")?.y).toBe(tied.get("a2")?.y);
});

test("no two regions side by side touch, and a short last row fills its system", () => {
	const { regions } = layoutTerrain(reviewOf([0, 0, 0], [0], [0], [0]));
	const boxes = regions.map(({ id, kind, systemId, border }) => {
		const outline = outlineOf(border);
		const xs = outline.map(({ x }) => x);
		const zs = outline.map(({ y }) => y);
		const [left, right] = [Math.min(...xs), Math.max(...xs)];
		const [back, front] = [Math.min(...zs), Math.max(...zs)];
		return { id, parent: kind === "system" ? "" : systemId, left, right, back, front };
	});
	for (const one of boxes) {
		for (const other of boxes) {
			if (one.id !== other.id && one.parent === other.parent) {
				const apart = [
					other.left - one.right,
					one.left - other.right,
					other.back - one.front,
					one.back - other.front,
				];
				expect(Math.max(...apart)).toBeGreaterThan(1);
			}
		}
	}
	const [first, second, third] = ["a0", "a1", "a2"].map((id) => boxes.find((box) => box.id === id));
	expect(third).toMatchObject({ left: first?.left, right: second?.right });
});

test("two peaks side by side, or one behind the other, meet in a saddle above the ground", () => {
	const { field, regions } = layoutTerrain(reviewOf([1, 1, 1, 1]));
	const [, corner, beside, before] = regions.map(({ anchor }) => anchor);
	const { x = 0, z = 0 } = corner ?? {};

	expect(beside?.z).toBe(z);
	expect(before?.x).toBe(x);
	expect(onTerrain(field, (x + (beside?.x ?? 0)) / 2, z).y).toBeGreaterThan(0);
	expect(onTerrain(field, x, (z + (before?.z ?? 0)) / 2).y).toBeGreaterThan(0);
});

test("the field has a node for every unit of the ground, both edges included", () => {
	const { field, extent } = layoutTerrain(reviewOf([1, 1], [1]));

	expect(field.columns).toBe(extent.width + 1);
	expect(field.rows).toBe(extent.depth + 1);
	expect(field.heights).toHaveLength(field.columns * field.rows);
	expect(extent.height).toBe(Math.max(...field.heights));
});
