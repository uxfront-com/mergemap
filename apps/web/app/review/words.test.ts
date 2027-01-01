import type { Pattern, PatternTransformation } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { editText, groupName, groupSentence } from "./words";

const replace = (from: string, to: string): PatternTransformation => ({
	kind: "replace-text",
	from,
	to,
});
const varying = { value: 0 };

test.each<[string, PatternTransformation]>([
	["Replace “oldClock” with “newClock”", replace("oldClock", "newClock")],
	["Remove “ as any”", replace(" as any", "")],
	[
		"Add “see …” after “warning …: rule”",
		{
			kind: "insert-lines",
			after: [{ text: "warning " }, varying, { text: ": rule" }],
			lines: [[{ text: "see " }, varying]],
		},
	],
	[
		"Add “a\n\nb” after “…”",
		{ kind: "insert-lines", after: [varying], lines: [[{ text: "a" }], [], [{ text: "b" }]] },
	],
	["Add 1 empty line after “x”", { kind: "insert-lines", after: [{ text: "x" }], lines: [[]] }],
	[
		"Add 2 empty lines after an empty line",
		{ kind: "insert-lines", after: [], lines: [[], [{ text: "\t" }]] },
	],
])("an edit reads as %j", (words, transformation) => {
	expect(editText(transformation)).toBe(words);
});

const pattern: Pattern = {
	id: "pattern_1",
	ruleId: "replace-text",
	ruleVersion: "1",
	comparisonId: "cmp_1",
	manifestDigest: `sha256:${"6".repeat(64)}`,
	candidates: [],
	matches: [],
	exceptions: [],
};
const byRule = "Each of these files changes only by the rule replace-text, version 1.";

test("a group without its edit goes by its rule", () => {
	expect(groupName(pattern)).toBe("replace-text");
	expect(groupSentence(pattern)).toBe(byRule);
});

test("a group is said by its edit before its rule, and a long edit is cut", () => {
	const short = { ...pattern, transformation: replace("a", "b") };
	expect(groupSentence(short)).toBe(`Replace “a” with “b”. ${byRule}`);
	const long = { ...pattern, transformation: replace("🙂".repeat(2000), "b") };
	expect(groupSentence(long)).toBe(`Replace “${"🙂".repeat(191)}… ${byRule}`);
});
