import { expect, test } from "vitest";

import { readAddress, writeAddress } from "./address";
import type { Query, Selection } from "./address";

const everything: Selection = {
	comparisonId: "cmp_1",
	areaId: "sub_a",
	fileId: "file_a",
	scope: "system",
	view: "tree",
	pathId: "path_a",
	patternId: "cmp_1/rule",
	anchorId: "ev_a",
};

/** The selection an address reads as, when every part of it can be read. */
function selectionOf(segment: string, query: Query): Selection {
	const { address, problems } = readAddress("review", segment, query);
	expect(problems).toEqual([]);
	return address.selection;
}

test("an address holds only IDs and view names", () => {
	const more = {
		...everything,
		scrollTop: 1200,
		draft: "This retries forever.",
		pendingWrites: ["op_1"],
		camera: { x: 1, y: 2, zoom: 3 },
		source: "export const retry = 3;",
	};
	expect(writeAddress({ reviewId: "review", tab: "findings", selection: more })).toEqual({
		path: "/reviews/review/findings",
		query: {
			comparison: "cmp_1",
			area: "sub_a",
			file: "file_a",
			scope: "system",
			view: "tree",
			path: "path_a",
			pattern: "cmp_1/rule",
			anchor: "ev_a",
		},
	});
});

test("an address reads as the place it was written for", () => {
	const place = { reviewId: "review", tab: "review-changes", selection: everything } as const;
	const { query } = writeAddress(place);
	expect(readAddress("review", "review-changes", query)).toEqual({ address: place, problems: [] });
});

test("a line is written beside its file, and reads back on its side", () => {
	for (const [name, line] of [
		["new-89", { side: "new", number: 89 }],
		["old-12", { side: "old", number: 12 }],
	] as const) {
		expect(written({ fileId: "file_a", line })).toEqual({ file: "file_a", line: name });
		expect(selectionOf("review-changes", { file: "file_a", line: name }).line).toEqual(line);
	}
});

test.each([
	"89",
	"new",
	"new-",
	"new-0",
	"new-089",
	"new--1",
	"new-1.5",
	"new-1e3",
	"New-1",
	"both-1",
	"new-1 ",
	"new-1\n",
	`new-${"9".repeat(20)}`,
])("a line that can't be read is a problem: %j", (name) => {
	const { address, problems } = readAddress("review", "overview", { file: "file_a", line: name });
	expect(address.selection).toMatchObject({ fileId: "file_a", line: undefined });
	expect(problems).toEqual([{ part: "line", message: `This review has no line “${name}”.` }]);
});

test("an address with a line and an anchor keeps the anchor, and says so", () => {
	const { address, problems } = readAddress("review", "overview", {
		line: "new-1",
		anchor: "ev_a",
	});
	expect(address.selection).toMatchObject({ line: undefined, anchorId: "ev_a" });
	expect(problems).toEqual([
		{ part: "line", message: "This address gives both the line “new-1” and the anchor “ev_a”." },
	]);
});

test("a review's ID is one segment of the path, whatever it holds", () => {
	const { path } = writeAddress({ reviewId: "a/../b?c#d", selection: everything });
	expect(path).toBe("/reviews/a%2F..%2Fb%3Fc%23d/overview");
});

const written = (selection: Partial<Selection>) =>
	writeAddress({ reviewId: "r", selection: { scope: "file", view: "plan", ...selection } }).query;

test("the default scope and view are left out, and read back", () => {
	expect(written({})).toEqual({});
	expect(written({ patternId: "p", view: "patterns" })).toEqual({ pattern: "p" });
	expect(written({ patternId: "p" })).toEqual({ pattern: "p", view: "plan" });
	expect(written({ view: "patterns" })).toEqual({ view: "patterns" });

	expect(selectionOf("overview", {})).toMatchObject({ scope: "file", view: "plan" });
	expect(selectionOf("overview", { pattern: "p" })).toMatchObject({ view: "patterns" });
	expect(selectionOf("overview", { pattern: "p", view: "plan" })).toMatchObject({ view: "plan" });
});

test("an old view of the files opens the tree, whatever view the link gives", () => {
	expect(selectionOf("files-changed", { view: "plan", pattern: "p" }).view).toBe("tree");
	expect(selectionOf("behavior-review", {}).view).toBe("tree");
	expect(selectionOf("review", { view: "plan" }).view).toBe("plan");
});

test("a parameter with no value selects nothing, and an unknown one is ignored", () => {
	expect(selectionOf("", { file: "", path: null, scope: "", utm_source: "mail" })).toEqual(
		selectionOf("", {}),
	);
});

test.each(["constructor", "__proto__", "Overview", "overview "])(
	"%j is no tab, scope or view",
	(name) => {
		const { address, problems } = readAddress("review", name, { scope: name, view: name });
		expect(address.tab).toBeUndefined();
		expect(problems.map(({ part }) => part)).toEqual(["tab", "scope", "view"]);
	},
);

test("a parameter given twice selects neither value", () => {
	const { address, problems } = readAddress("review", "overview", { comparison: ["a", "b"] });
	expect(address.selection.comparisonId).toBeUndefined();
	expect(problems).toEqual([
		{ part: "comparison", message: "This address gives more than one comparison: “a” and “b”." },
	]);
});

test("since: an address names an earlier comparison right after the open one, and reads it back", () => {
	const selection = { ...everything, since: "cmp_0" };
	const place = { reviewId: "review", tab: "review-changes", selection } as const;
	const { query } = writeAddress(place);
	expect(Object.keys(query).slice(0, 3)).toEqual(["comparison", "since", "area"]);
	expect(query.since).toBe("cmp_0");
	expect(readAddress("review", "review-changes", query)).toEqual({ address: place, problems: [] });
	expect(written({ comparisonId: "cmp_1" })).toEqual({ comparison: "cmp_1" });
});

test("since: two of them are a problem that names both, and an empty one is none", () => {
	const { address, problems } = readAddress("review", "overview", { since: ["cmp_1", "cmp_2"] });
	expect(address.selection.since).toBeUndefined();
	expect(problems).toEqual([
		{ part: "since", message: "This address gives more than one since: “cmp_1” and “cmp_2”." },
	]);
	expect(selectionOf("overview", { since: "" }).since).toBeUndefined();
});
