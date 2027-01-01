import type { Pattern, PatternTransformation } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { groupNames } from "./group-names";

const replace = (from: string, to: string): PatternTransformation => ({
	kind: "replace-text",
	from,
	to,
});
const groupsOf = (...edits: Array<PatternTransformation | undefined>): Array<Pattern> =>
	edits.map((transformation, index) => ({
		id: `pattern_${index + 1}`,
		ruleId: transformation?.kind ?? "replace-text",
		ruleVersion: "1",
		comparisonId: "cmp_1",
		manifestDigest: `sha256:${"6".repeat(64)}`,
		candidates: [],
		matches: [],
		exceptions: [],
		...(transformation && { transformation }),
	}));
const namesOf = (...edits: Array<PatternTransformation | undefined>): Array<string> => [
	...groupNames(groupsOf(...edits)).values(),
];
const words = (count: number, word = "word"): string =>
	Array.from({ length: count }, (_, index) => `${word}${index}`).join(" ");

const long = words(60);
test.each([
	["early", replace(`alpha ${long}`, "x"), replace(`beta ${long}`, "x"), ["alpha", "beta"]],
	[
		"in the middle",
		replace(`${long} left ${long}`, "x"),
		replace(`${long} right ${long}`, "x"),
		["left", "right"],
	],
	["late", replace(`${long} first`, "x"), replace(`${long} second`, "x"), ["first", "second"]],
	["only in what it becomes", replace(long, "one"), replace(long, "two"), ["one", "two"]],
	[
		"in one long word",
		replace("a".repeat(210), "x"),
		replace(`${"a".repeat(209)}b`, "x"),
		["a”", "b”"],
	],
	[
		"by an addition at the end",
		replace(long, `x ${long}`),
		replace(long, `x ${long} y`),
		["word59”", "y”"],
	],
])("group: C15 two long edits that differ %s read differently", (_, a, b, parts) => {
	const names = namesOf(a, b);
	expect(new Set(names).size).toBe(2);
	for (const [index, name] of names.entries()) {
		expect(name).toContain(parts[index]);
		expect(name).toContain("…");
		expect([...name].length).toBeLessThanOrEqual(60);
		expect(name).toMatch(/^Replace “/);
	}
	// The order of the list doesn't change what a group is called.
	expect(namesOf(b, a)).toEqual(names.toReversed());
});

test("group: C15 a name shows what differs from the closest edit, wherever that is in the list", () => {
	const names = namesOf(
		replace(`${long} first`, "x"),
		replace(`other ${long}`, "x"),
		replace(`${long} second`, "x"),
	);
	expect(names[0]).toContain("first");
	expect(names[2]).toContain("second");
});

test("group: C15 two edits that read the same have their place in the list", () => {
	const names = namesOf(replace("a", "b"), replace("c", "d"), replace("a", "b"));
	expect(names).toEqual([
		"Replace “a” with “b”, group 1",
		"Replace “c” with “d”",
		"Replace “a” with “b”, group 3",
	]);
	const spaced = namesOf(replace("a b", "c"), replace("a  b", "c"));
	expect(new Set(spaced).size).toBe(2);
	expect(namesOf(replace("a\n\tb", "c"))).toEqual(["Replace “a b” with “c”"]);
});

/** An edit whose name has this many characters. */
const whole = (length: number) => replace("🙂".repeat(length - 19), "b");

test("group: C15 a name that fits shows whole, and is cut by whole characters otherwise", () => {
	expect(namesOf(whole(60))).toEqual([`Replace “${"🙂".repeat(41)}” with “b”`]);
	const [cut = ""] = namesOf(whole(61));
	expect([...cut]).toHaveLength(60);
	expect(cut).toBe(`Replace “${"🙂".repeat(42)}” with “…`);
	expect(cut.isWellFormed()).toBe(true);
});

test("group: C15 a shared group says what was done, and its place", () => {
	const [first, second, third] = groupsOf(undefined, undefined, undefined);
	const names = groupNames([
		{ ...first, ruleId: "replace-text" },
		{ ...second, ruleId: "insert-lines" },
		{ ...third, ruleId: "a-rule-of-tomorrow" },
	] as Array<Pattern>);
	expect([...names.values()]).toEqual([
		"Replaced text, group 1",
		"Added lines, group 2",
		"a-rule-of-tomorrow, group 3",
	]);
	expect(groupNames([]).size).toBe(0);
});

test("group: C15 a thousand long edits that start alike are named, each in its own way", () => {
	const edits = Array.from({ length: 1000 }, (_, index) => replace(`${long} ${index}`, long));
	const names = namesOf(...edits);
	expect(new Set(names).size).toBe(1000);
});
