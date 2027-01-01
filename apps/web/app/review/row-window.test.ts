import { expect, test } from "vitest";

import {
	BLOCK_ROWS,
	blocksWithin,
	blockWeights,
	PAGE_ROWS,
	pageAt,
	rowAfterKey,
	stopsAround,
	windowItems,
} from "./row-window";

test("the blocks add up their rows, and the last one has what is left", () => {
	expect(blockWeights(BLOCK_ROWS * 2 + 3, (index) => (index === 0 ? 5 : 1))).toEqual([
		BLOCK_ROWS + 4,
		BLOCK_ROWS,
		3,
	]);
	expect(blockWeights(0, () => 1)).toEqual([]);
});

test.each([
	["the top", -50, 50, [0]],
	["an edge, which isn't in it yet", 0, 100, [0]],
	["the middle", 150, 250, [1, 2]],
	["the bottom", 350, 900, [3]],
	["a place above the list", -900, -800, [0]],
	["a place below the list", 900, 1000, [3]],
])("the blocks at %s", (_, top, bottom, blocks) => {
	expect(blocksWithin([100, 100, 100, 100], top, bottom)).toEqual(blocks);
});

test("each run of blocks that aren't drawn is one gap, as tall as they are", () => {
	const count = BLOCK_ROWS * 4 + 2;
	const items = windowItems(count, new Set([2, 4]), [10, 20, 30, 40, 50]);
	expect(items.filter(({ gap }) => gap !== undefined)).toEqual([
		{ index: 0, gap: 30 },
		{ index: BLOCK_ROWS * 3, gap: 40 },
	]);
	expect(items.filter(({ gap }) => gap === undefined).map(({ index }) => index)).toEqual([
		...Array.from({ length: BLOCK_ROWS }, (_, row) => BLOCK_ROWS * 2 + row),
		count - 2,
		count - 1,
	]);
});

test.each([
	[0, 0, PAGE_ROWS],
	[PAGE_ROWS - 1, 0, PAGE_ROWS],
	[PAGE_ROWS, PAGE_ROWS, PAGE_ROWS * 2],
	[PAGE_ROWS * 2, PAGE_ROWS * 2, PAGE_ROWS * 2 + 7],
	// The list got shorter since the page was opened.
	[PAGE_ROWS * 9, PAGE_ROWS * 2, PAGE_ROWS * 2 + 7],
])("row %i is on the page from %i to %i", (index, from, to) => {
	expect(pageAt(PAGE_ROWS * 2 + 7, index)).toEqual({ from, to });
});

test("the stops around a row are the nearest on each side, and never the row itself", () => {
	expect(stopsAround([3, 8, 20], 8)).toEqual([3, 20]);
	expect(stopsAround([3, 8, 20], 1)).toEqual([3]);
	expect(stopsAround([], 1)).toEqual([]);
});

const noModifier = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
test.each([
	["ArrowDown", 4, 5],
	["ArrowDown", 9, 9],
	["ArrowUp", 4, 3],
	["ArrowUp", 0, 0],
	["Home", 4, 0],
	["End", 4, 9],
	["Enter", 4, undefined],
])("%s from row %i of 10 goes to %s", (key, index, next) => {
	expect(rowAfterKey({ ...noModifier, key }, index, 10)).toBe(next);
});

test.each(["altKey", "ctrlKey", "metaKey", "shiftKey"])(
	"a key with %s is the browser's",
	(held) => {
		expect(rowAfterKey({ ...noModifier, [held]: true, key: "End" }, 4, 10)).toBeUndefined();
	},
);
