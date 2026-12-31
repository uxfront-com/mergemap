import { expect, test } from "vitest";

import { linesIn, MAX_LINES } from "./lines";

const numbered = (count: number) =>
	Array.from({ length: count }, (_, index) => `line ${index + 1}\n`).join("");

test("a range gives its own lines, with what each one ends in", () => {
	const text = "one\r\ntwo\nthree";
	expect(linesIn(text, { startLine: 1, endLine: 2 })).toEqual({
		firstLine: 1,
		lines: ["one\r\n", "two\n"],
	});
	expect(linesIn(text, { startLine: 3, endLine: 3 })).toEqual({ firstLine: 3, lines: ["three"] });
});

test("a range past the end gives what's there, and one that starts there nothing", () => {
	const text = numbered(4);
	expect(linesIn(text, { startLine: 3, endLine: 9 })?.lines).toEqual(["line 3\n", "line 4\n"]);
	expect(linesIn(text, { startLine: 5, endLine: 9 })).toBeUndefined();
	expect(linesIn("", { startLine: 1, endLine: 1 })).toBeUndefined();
});

test("a long range gives its first lines, and no more", () => {
	const found = linesIn(numbered(500), { startLine: 11, endLine: 500 });
	expect(found?.lines).toHaveLength(MAX_LINES);
	expect([found?.lines[0], found?.lines.at(-1)]).toEqual(["line 11\n", "line 210\n"]);
});
