import type { BehaviorChange } from "@mergemap/contracts";
import { expect, test } from "vitest";

import {
	behaviorDigest,
	contextDigest,
	manifestDigest,
	patchDigest,
	patternId,
	splitLines,
} from "./digest";
import { manifestDigest as exported } from "./index";
import { byCodePoint } from "./order";
import { digestOf, objectId } from "./test-support";

test.each(["", "\n", "a", "a\nb", "a\nb\n", "a\n\nb\n\n", "a\r\nb\r\n", "\u{1F600}\n"])(
	"splitLines gives lines that put together are the text %j",
	(text) => {
		expect(splitLines(text).join("")).toBe(text);
	},
);

test("splitLines keeps each line's newline, so a final newline is part of the last line", () => {
	expect(splitLines("")).toEqual([]);
	expect(splitLines("a\nb\n")).toEqual(["a\n", "b\n"]);
	expect(splitLines("a\nb")).toEqual(["a\n", "b"]);
	expect(splitLines("\n\n")).toEqual(["\n", "\n"]);
});

const lines = splitLines("one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n");

test("contextDigest is the SHA-256 of the range with three lines each side", async () => {
	// The SHA-256 of the UTF-8 bytes of ["two\nthree\nfour\n","five\n","six\nseven\neight\n"] as JSON.
	expect(await contextDigest(lines, 5, 5)).toBe(
		"sha256:d66dc696843b8049a85b43c32610e0a92344ed4864caa58b9f9ba9d98db20cc6",
	);
});

test("contextDigest covers as many lines as the text has at its first and last lines", async () => {
	const first = await contextDigest(lines, 1, 2);
	const last = await contextDigest(lines, 9, 9);

	expect(first).toBe(await contextDigest(splitLines("one\ntwo\nthree\nfour\nfive\nother\n"), 1, 2));
	expect(last).toBe(await contextDigest(splitLines("other\nsix\nseven\neight\nnine\n"), 5, 5));
});

test("contextDigest changes with a line inside its context, and not with one outside it", async () => {
	const digest = await contextDigest(lines, 5, 5);
	const edited = (line: number) => lines.map((text, index) => (index === line - 1 ? "x\n" : text));

	expect(await contextDigest(edited(1), 5, 5)).toBe(digest);
	expect(await contextDigest(edited(9), 5, 5)).toBe(digest);
	for (const line of [2, 3, 4, 5, 6, 7, 8]) {
		expect(await contextDigest(edited(line), 5, 5)).not.toBe(digest);
	}
});

test("contextDigest tells the range from the lines around it", async () => {
	const text = splitLines("a\na\na\na\na\na\na\na\n");

	expect(await contextDigest(text, 4, 4)).not.toBe(await contextDigest(text, 4, 5));
});

test.each([
	[0, 1],
	[3, 2],
	[9, 10],
	[1.5, 2],
])(
	"contextDigest throws for lines %d to %d, which the text doesn't have",
	async (startLine, endLine) => {
		await expect(contextDigest(lines, startLine, endLine)).rejects.toThrow(RangeError);
	},
);

const pairs = [
	{ fileId: "file_b", patchDigest: digestOf("2") },
	{ fileId: "file_a", patchDigest: digestOf("1") },
];

const about = { id: "cmp_1/rule", ruleId: "rule", ruleVersion: "1", comparisonId: "cmp_1" };

test("manifestDigest is the SHA-256 of the pattern, the rule, the comparison and the candidates by file ID", async () => {
	// The SHA-256 of ["cmp_1/rule","rule","1","cmp_1",[["file_a","sha256:11…"],["file_b","sha256:22…"]]] as JSON.
	const digest = await manifestDigest(about, pairs);

	expect(digest).toBe("sha256:2d2b21a5c92cb35dbe368d8292c386a13111fc8628e7c6360aaf7df9a8fe891f");
	expect(await manifestDigest(about, [...pairs].reverse())).toBe(digest);
});

test("the package exports manifestDigest, so a service can check a group's digest", () => {
	expect(exported).toBe(manifestDigest);
});

test.each([
	["the pattern's ID", { id: "cmp_1/rule/2" }],
	["the rule", { ruleId: "other" }],
	["the rule's version", { ruleVersion: "2" }],
	["the comparison", { comparisonId: "cmp_2" }],
])("manifestDigest changes with %s", async (_, changed) => {
	const digest = await manifestDigest(about, pairs);

	expect(await manifestDigest({ ...about, ...changed }, pairs)).not.toBe(digest);
});

test("manifestDigest changes with the candidates and with a candidate's patch", async () => {
	const digest = await manifestDigest(about, pairs);

	expect(await manifestDigest(about, pairs.slice(1))).not.toBe(digest);
	const [, ...others] = pairs;
	const moved = { fileId: "file_b", patchDigest: digestOf("3") };
	expect(await manifestDigest(about, [moved, ...others])).not.toBe(digest);
});

test("patternId is the comparison, the rule and a short digest of the edit it makes", async () => {
	const edit = { kind: "replace-text", from: "oldClock", to: "newClock" } as const;

	expect(await patternId("cmp_1", "rule")).toBe("cmp_1/rule");
	// The start of the SHA-256 of {"kind":"replace-text","from":"oldClock","to":"newClock"}.
	expect(await patternId("cmp_1", "replace-text", edit)).toBe("cmp_1/replace-text/ed8bc8dc1a5f");
	expect(await patternId("cmp_1", "replace-text", { ...edit, to: "clock" })).not.toBe(
		"cmp_1/replace-text/ed8bc8dc1a5f",
	);
});

test("byCodePoint orders as UTF-8 bytes do, where UTF-16 units differ", () => {
	const names = ["\u{1F600}", "\uFF5E", "b", "a", "ab", "", "B"];

	expect([...names].sort(byCodePoint)).toEqual(["", "B", "a", "ab", "b", "\uFF5E", "\u{1F600}"]);
	// JavaScript's own order puts the two the other way round.
	expect(["\u{1F600}", "\uFF5E"].sort()).toEqual(["\u{1F600}", "\uFF5E"]);
});

const change = {
	oldPath: "a.ts",
	newPath: "b.ts",
	oldMode: "100644",
	newMode: "100755",
	oldBlob: objectId("1"),
	newBlob: objectId("2"),
};

test("patchDigest is the SHA-256 of a change's paths, modes and blob IDs", async () => {
	// The SHA-256 of ["a.ts","b.ts","100644","100755","11…","22…"] as JSON.
	expect(await patchDigest(change)).toBe(
		"sha256:4e2395bceecee997bc7a47fb5eef4f5100c75464762d96b253d5d96a2d2805e1",
	);
});

test("patchDigest changes with each side's path, mode and blob, and with a side that is gone", async () => {
	const changes = [
		change,
		{ ...change, oldPath: "c.ts" },
		{ ...change, newPath: "c.ts" },
		{ ...change, oldMode: "100755" },
		{ ...change, newMode: "100644" },
		{ ...change, oldBlob: objectId("3") },
		{ ...change, newBlob: objectId("3") },
		{ ...change, oldPath: null, oldMode: null, oldBlob: null },
	];

	expect(new Set(await Promise.all(changes.map(patchDigest))).size).toBe(changes.length);
});

const behavior = (id: string, fields: Partial<BehaviorChange> = {}): BehaviorChange => ({
	id,
	entity: { kind: "file", id: "file_a" },
	sectionId: id,
	baseText: "Before.",
	proposedText: "After.",
	origin: "authored",
	evidenceIds: [],
	verification: "unverified",
	anchors: [],
	...fields,
});

test("behaviorDigest is the same in any order, and there is one for no change", async () => {
	const changes = [behavior("b"), behavior("a"), behavior("\u{1F600}")];
	const digest = await behaviorDigest(changes);

	expect(digest).toMatch(/^sha256:[0-9a-f]{64}$/);
	expect(await behaviorDigest([...changes].reverse())).toBe(digest);
	expect(changes.map(({ id }) => id)).toEqual(["b", "a", "\u{1F600}"]);
	expect(await behaviorDigest([])).toMatch(/^sha256:[0-9a-f]{64}$/);
	expect(await behaviorDigest([])).not.toBe(digest);
});

test.each<[string, Partial<BehaviorChange>]>([
	["entity", { entity: { kind: "file", id: "file_b" } }],
	["kind of entity", { entity: { kind: "subsystem", id: "file_a" } }],
	["section", { sectionId: "b" }],
	["base text", { baseText: "Before" }],
	["missing base text", { baseText: null }],
	["proposed text", { proposedText: "" }],
	["removed section", { proposedText: null }],
])("behaviorDigest changes with the %s", async (_, fields) => {
	expect(await behaviorDigest([behavior("a", fields)])).not.toBe(
		await behaviorDigest([behavior("a")]),
	);
});

test("behaviorDigest stays the same when only the record around the texts changes", async () => {
	const again = behavior("a", { evidenceIds: ["ev_1"], verification: "failed" });
	expect(await behaviorDigest([{ ...again, id: "bc_9" }])).toBe(
		await behaviorDigest([behavior("a")]),
	);
});
