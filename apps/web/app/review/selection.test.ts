import { expect, test } from "vitest";

import type { Selection, Tab } from "./address";
import { entitiesAt, resolveSelection } from "./selection";
import { madeUpReview } from "./test-support";

const resolve = (selection: Partial<Selection>, tab: Tab = "review-changes") =>
	resolveSelection(madeUpReview(), {
		reviewId: "review",
		tab,
		selection: { scope: "file", view: "plan", ...selection },
	});

function names(fileId: string, scope: Selection["scope"]): Array<string> {
	const { file } = resolve({ fileId }).selected;
	return file === undefined
		? []
		: entitiesAt(madeUpReview().manifest, file, scope).map(({ name }) => name);
}

test("a scope names each owner in the file's order, and each system once", () => {
	expect(names("file_shared", "file")).toEqual(["s.ts"]);
	expect(names("file_shared", "subsystem")).toEqual(["Three", "Two", "One"]);
	expect(names("file_shared", "system")).toEqual(["System B", "System A"]);
	expect(names("file_free", "subsystem")).toEqual([]);
	expect(names("file_free", "system")).toEqual([]);
});

test("a removed file goes by its old path, and an unchanged file can be selected", () => {
	expect(resolve({ fileId: "file_free" }).selected.file?.path).toBe("gone.ts");
	expect(resolve({ fileId: "file_same" }).selected.file?.path).toBe("same.ts");
});

test("an anchor lands in the named file, or in its own first file, which it selects", () => {
	const named = resolve({ fileId: "file_shared", anchorId: "ev_two" });
	expect(named.selected.anchor?.target).toMatchObject({ startLine: 9 });
	expect(named.address.selection.fileId).toBe("file_shared");

	const alone = resolve({ anchorId: "ev_two" });
	expect(alone.selected.anchor?.target).toMatchObject({ startLine: 4 });
	expect(alone.address.selection.fileId).toBe("file_a");
});

test("an ID in both kinds of record means the evidence, which may be on a whole file", () => {
	expect(resolve({ anchorId: "both" }).selected).toMatchObject({
		file: { fileId: "file_same" },
		anchor: { about: "The evidence.", target: { kind: "file" } },
	});
});

test("an anchor with no place in the named file, or in any, is a problem", () => {
	const elsewhere = resolve({ fileId: "file_free", anchorId: "ev_two" });
	expect(elsewhere.problems).toEqual([
		{ part: "anchor", message: "The anchor “ev_two” has no line in the file “file_free”." },
	]);
	expect(elsewhere.selected.file?.fileId).toBe("file_free");
	expect(elsewhere.address.selection.anchorId).toBeUndefined();

	const nowhere = resolve({ anchorId: "bc_removed" });
	expect(nowhere.problems).toEqual([
		{ part: "anchor", message: "The anchor “bc_removed” has no line in this review." },
	]);
	expect(nowhere.selected.file).toBeUndefined();
});

test("an unknown file selects no file, and not the one its anchor is in", () => {
	const { selected, address, problems } = resolve({ fileId: "file_x", anchorId: "ev_two" });
	expect(problems).toEqual([{ part: "file", message: "This review has no file “file_x”." }]);
	expect(selected.file).toBeUndefined();
	expect(selected.anchor).toBeUndefined();
	expect(address.selection).toMatchObject({ fileId: undefined, anchorId: undefined });
});

test("each ID that leads nowhere is a problem, and the others stay selected", () => {
	const { selected, address, problems } = resolve({
		fileId: "file_a",
		pathId: "path_1",
		patternId: "constructor",
	});
	expect(problems).toEqual([
		{ part: "pattern", message: "This review has no pattern “constructor”." },
	]);
	expect(selected).toMatchObject({ file: { path: "a.ts" }, path: { question: "Why?" } });
	expect(address.selection).toMatchObject({ comparisonId: "cmp_1", pathId: "path_1" });
	expect(address.selection.patternId).toBeUndefined();
});

test("a line needs a file, and a side that file has", () => {
	const added = { side: "new", number: 4 } as const;
	const old = { side: "old", number: 4 } as const;

	const found = resolve({ fileId: "file_a", line: added });
	expect(found.problems).toEqual([]);
	expect(found.selected.line).toEqual(added);
	expect(found.address.selection.line).toEqual(added);
	expect(resolve({ fileId: "file_same", line: old }).selected.line).toEqual(old);

	const noSide = resolve({ fileId: "file_a", line: old });
	expect(noSide.problems).toEqual([
		{
			part: "line",
			message: "The file “file_a” has no old side, so it has no line “old-4”.",
		},
	]);
	expect(noSide.selected).toMatchObject({ file: { fileId: "file_a" }, line: undefined });
	expect(noSide.address.selection.line).toBeUndefined();

	expect(resolve({ line: added }).problems).toEqual([
		{ part: "line", message: "The line “new-4” needs a file." },
	]);
	const unknown = resolve({ fileId: "file_x", line: added });
	expect(unknown.problems.map(({ part }) => part)).toEqual(["file"]);
	expect(unknown.selected.line).toBeUndefined();
});

test("an area is a system or a subsystem, beside the file that's open", () => {
	const { selected, address, problems } = resolve({ areaId: "sub_2", fileId: "file_a" });
	expect(problems).toEqual([]);
	expect(selected.area).toEqual({ kind: "subsystem", id: "sub_2", name: "Two" });
	expect(selected.file?.fileId).toBe("file_a");
	expect(address.selection).toMatchObject({ areaId: "sub_2", fileId: "file_a" });
	expect(resolve({ areaId: "sys_b" }).selected.area).toEqual({
		kind: "system",
		id: "sys_b",
		name: "System B",
	});

	const unknown = resolve({ areaId: "file_a" });
	expect(unknown.problems).toEqual([
		{ part: "area", message: "This review has no area “file_a”." },
	]);
	expect(unknown.address.selection.areaId).toBeUndefined();
});

test("off Review changes, an anchor names its record wherever it is", () => {
	for (const [change, target] of [
		[{ anchorId: "ev_two" }, { startLine: 4 }],
		[{ fileId: "file_shared", anchorId: "ev_two" }, { startLine: 9 }],
		[{ fileId: "file_free", anchorId: "ev_two" }, undefined],
		[{ anchorId: "bc_removed" }, undefined],
	] as const) {
		const { selected, address, problems } = resolve(change, "findings");
		expect(problems).toEqual([]);
		expect(address.selection.anchorId).toBe(change.anchorId);
		expect(selected.anchor?.id).toBe(change.anchorId);
		if (target === undefined) {
			expect(selected.anchor?.target).toBeUndefined();
		} else {
			expect(selected.anchor?.target).toMatchObject(target);
		}
	}
	expect(resolve({ anchorId: "ev_x" }, "findings").problems).toHaveLength(1);
});
