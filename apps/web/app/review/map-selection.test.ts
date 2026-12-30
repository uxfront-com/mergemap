import { layoutTerrain, pointsAt } from "@mergemap/terrain";
import type { Level } from "@mergemap/terrain";
import { expect, test } from "vitest";

import { mapSelection } from "./map-selection";
import { madeUpReview } from "./test-support";

/** Two comparisons of one review. The second lists `z.ts` before `a.ts`, and has no `b.ts`. */
function comparisons() {
	const { manifest } = madeUpReview("review", "cmp_1");
	const [first, ...others] = manifest.files;
	if (first === undefined) {
		throw new Error("The made-up review has no file.");
	}
	const fileAt = (name: string) => ({ ...first, fileId: `file_${name}`, newPath: `${name}.ts` });
	return {
		before: { ...manifest, files: [fileAt("b"), first, ...others] },
		after: {
			...madeUpReview("review", "cmp_2").manifest,
			files: [fileAt("z"), ...others, first],
		},
	};
}

/** What the point that holds a file opens at a level. */
function choose(
	manifest: ReturnType<typeof comparisons>["before"],
	level: Level,
	holding: string,
	openFileId?: string,
) {
	const point = pointsAt(layoutTerrain(manifest), level).find(({ fileIds }) =>
		fileIds.includes(holding),
	);
	if (point === undefined) {
		throw new Error(`No ${level} point holds ${holding}.`);
	}
	return mapSelection(manifest, point, openFileId);
}

test("C18: a point keeps the open file when it holds it, in either comparison", () => {
	const { before, after } = comparisons();
	for (const level of ["system", "subsystem"] as const) {
		expect(choose(before, level, "file_b", "file_a")).toEqual({ fileId: "file_a", scope: level });
		expect(choose(after, level, "file_z", "file_a")).toEqual({ fileId: "file_a", scope: level });
	}
});

test("C18: otherwise it opens its first file, in the order of the comparison shown", () => {
	const { before, after } = comparisons();
	for (const open of [undefined, "file_free", "file_not_here"]) {
		expect(choose(before, "system", "file_a", open)?.fileId).toBe("file_b");
		expect(choose(after, "system", "file_a", open)?.fileId).toBe("file_z");
	}
	// `file_b` is open and isn't in the second comparison, so nothing outside it is opened.
	expect(choose(after, "system", "file_a", "file_b")?.fileId).toBe("file_z");
});

test("C18: a file on its own opens at the file's scope, and so does a group's file", () => {
	const { before } = comparisons();
	expect(choose(before, "system", "file_free", "file_a")).toEqual({
		fileId: "file_free",
		scope: "file",
	});
	expect(mapSelection(before, { kind: "group", fileIds: ["file_a", "file_b"] })).toEqual({
		fileId: "file_b",
		scope: "file",
	});
});

test("C18: a point with no changed file opens nothing, even with a file open", () => {
	const { before } = comparisons();
	expect(mapSelection(before, { kind: "system", fileIds: [] }, "file_a")).toBeUndefined();
});
