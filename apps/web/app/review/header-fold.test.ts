import { expect, test } from "vitest";

import { foldHeader } from "./header-fold";

const travel = 44;
const foldedAt = (scrollY: number, openedAt?: number) =>
	foldHeader(scrollY, travel, openedAt).folded;
/** The page moves up by the scroll, and the header's lower edge by what folded. */
const moved = (scrollY: number) => scrollY - foldedAt(scrollY);

test("T37: the header folds by the distance scrolled, both ways, and past the top it's open", () => {
	expect([0, 10, 30, 44, 300].map((y) => foldedAt(y))).toEqual([0, 10, 30, 44, 44]);
	expect([300, 30, 10, 0, -60].map((y) => foldedAt(y))).toEqual([44, 30, 10, 0, 0]);
});

test("T38: a header opened part-way down folds again from there", () => {
	expect(foldHeader(600, travel, 600)).toEqual({ folded: 0, openedAt: 600 });
	expect(foldHeader(615, travel, 600)).toEqual({ folded: 15, openedAt: 600 });
	// All folded, it's as if it had never been opened.
	expect(foldHeader(700, travel, 600)).toEqual({ folded: travel, openedAt: 0 });
});

test("T38: scrolling up keeps an opened header open, and it folds from the highest place", () => {
	const up = foldHeader(500, travel, 600);
	expect(up).toEqual({ folded: 0, openedAt: 500 });
	expect(foldHeader(520, travel, up.openedAt)).toEqual({ folded: 20, openedAt: 500 });
	expect(foldHeader(-30, travel, 600)).toEqual({ folded: 0, openedAt: 0 });
});

test("T39: what's under the header moves only by the scroll past the folded header", () => {
	expect([0, 20, 44, 50, 244].map(moved)).toEqual([0, 0, 0, 6, 200]);
	expect([244, 50, 44, 20, 0].map(moved)).toEqual([200, 6, 0, 0, 0]);
});

test("a header with nothing to fold is always open", () => {
	expect(foldHeader(300, 0)).toEqual({ folded: 0, openedAt: 0 });
});
