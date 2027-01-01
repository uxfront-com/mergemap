import { validate } from "@mergemap/contracts";
import type { FileChange } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { manifestDigest } from "./digest";
import { exceptionReasons, matchPatterns } from "./patterns";
import type { PatternRule } from "./patterns";
import { blobId, comparison, digestOf, fileChange, sourceProvider } from "./test-support";

/** Renames every call of `legacy()` to `modern()`, in TypeScript files. */
const rename: PatternRule = {
	id: "rename-call",
	version: "1",
	accepts: (file) => (file.newPath ?? file.oldPath ?? "").endsWith(".ts"),
	edits: (oldLines) =>
		oldLines.flatMap((line, index) =>
			line.includes("legacy()")
				? [{ startLine: index + 1, count: 1, lines: [line.replace("legacy()", "modern()")] }]
				: [],
		),
};

const texts: Record<string, string> = {};
let blobs = 0;
const blobOf = (text: string): string => {
	blobs += 1;
	texts[blobId(blobs)] = text;
	return blobId(blobs);
};

/** A modified file with these two texts. */
const changed = (
	name: string,
	oldText: string,
	newText: string,
	fields: Partial<FileChange> = {},
) => fileChange(name, { oldBlob: blobOf(oldText), newBlob: blobOf(newText), ...fields });

const old = "start();\nlegacy();\nmiddle();\nlegacy();\nend();\n";
const renamed = "start();\nmodern();\nmiddle();\nmodern();\nend();\n";

const match = async (files: Array<FileChange>, rules = [rename]) =>
	matchPatterns(comparison, files, rules, sourceProvider(texts));
const only = async (file: FileChange) => {
	const [pattern] = await match([file]);
	return { matches: pattern?.matches, exceptions: pattern?.exceptions };
};
const excepted = (file: FileChange, reason: keyof typeof exceptionReasons) => ({
	matches: [],
	exceptions: [{ fileId: file.fileId, reason: exceptionReasons[reason] }],
});

test("matchPatterns matches a file whose whole change the rule explains", async () => {
	const file = changed("a", old, renamed);

	expect(await only(file)).toEqual({
		matches: [{ fileId: "file_a", occurrences: 2 }],
		exceptions: [],
	});
});

test("matchPatterns excepts a file with an extra edit", async () => {
	const file = changed("a", old, renamed.replace("end();", "finish();"));
	const added = changed("b", old, `${renamed}more();\n`);
	const removed = changed("c", old, renamed.replace("start();\n", ""));

	expect(await only(file)).toEqual(excepted(file, "extra"));
	expect(await only(added)).toEqual(excepted(added, "extra"));
	expect(await only(removed)).toEqual(excepted(removed, "extra"));
});

test("matchPatterns excepts a partial hunk", async () => {
	const first = changed("a", old, "start();\nmodern();\nmiddle();\nlegacy();\nend();\n");
	const second = changed("b", old, "start();\nlegacy();\nmiddle();\nmodern();\nend();\n");
	const none = changed("c", old, old);

	expect(await only(first)).toEqual(excepted(first, "partial"));
	expect(await only(second)).toEqual(excepted(second, "partial"));
	expect(await only(none)).toEqual(excepted(none, "partial"));
});

test("matchPatterns excepts an ambiguous match", async () => {
	const file = changed("a", old, renamed);
	const other = changed("b", "legacy();\n", "modern();\n", {
		newPath: "src/b.js",
		oldPath: "src/b.js",
	});
	const everywhere: PatternRule = { ...rename, id: "rename-everywhere", accepts: () => true };

	const patterns = await match([file, other], [rename, everywhere]);

	expect(
		patterns.map(({ ruleId, matches, exceptions }) => ({ ruleId, matches, exceptions })),
	).toEqual([
		{ ruleId: "rename-call", ...excepted(file, "ambiguous") },
		{
			ruleId: "rename-everywhere",
			matches: [{ fileId: "file_b", occurrences: 1 }],
			exceptions: [{ fileId: "file_a", reason: exceptionReasons.ambiguous }],
		},
	]);
});

test("matchPatterns excepts a file whose final newline changed", async () => {
	const file = changed("a", old, renamed.slice(0, -1));
	const gained = changed("b", old.slice(0, -1), renamed);

	expect(await only(file)).toEqual(excepted(file, "extra"));
	expect(await only(gained)).toEqual(excepted(gained, "extra"));
});

test("matchPatterns excepts a file when two of the rule's edits overlap", async () => {
	const overlapping: PatternRule = {
		...rename,
		edits: () => [
			{ startLine: 2, count: 2, lines: ["modern();\n", "middle();\n"] },
			{ startLine: 3, count: 1, lines: ["middle();\n"] },
		],
	};
	const file = changed("a", old, renamed);

	const [pattern] = await match([file], [overlapping]);
	expect(pattern?.exceptions).toEqual(excepted(file, "ambiguous").exceptions);
});

test("matchPatterns excepts a file the rule gives no edit for", async () => {
	const file = changed("a", "start();\n", "begin();\n");

	expect(await only(file)).toEqual(excepted(file, "unexplained"));
});

test.each([
	["a truncated patch", { patch: "truncated" as const }],
	["a binary patch", { patch: "binary" as const }],
	["an inaccessible patch", { patch: "inaccessible" as const }],
	["partial coverage", { coverage: "partial" as const }],
	["an old text the provider doesn't return", { oldBlob: blobId(900_001) }],
	["a new text the provider doesn't return", { newBlob: blobId(900_002) }],
])("matchPatterns excepts a file with %s as incomplete", async (_, fields) => {
	const file = changed("a", old, renamed, fields);

	expect(await only(file)).toEqual(excepted(file, "incomplete"));
});

test("matchPatterns reads an added file as an empty old text and a removed file as an empty new one", async () => {
	const header: PatternRule = {
		id: "add-header",
		version: "1",
		accepts: () => true,
		edits: (oldLines) => [
			oldLines.length === 0
				? { startLine: 1, count: 0, lines: ["// header\n"] }
				: { startLine: 1, count: oldLines.length, lines: [] },
		],
	};
	const added = changed("a", "", "// header\n", {
		status: "added",
		oldBlob: null,
		oldPath: null,
		oldMode: null,
	});
	const removed = changed("b", "gone();\n", "", {
		status: "removed",
		newBlob: null,
		newPath: null,
		newMode: null,
	});
	const notEmpty = changed("c", "", "// header\nmore();\n", {
		status: "added",
		oldBlob: null,
		oldPath: null,
		oldMode: null,
	});

	const [pattern] = await match([added, removed, notEmpty], [header]);

	expect(pattern?.matches).toEqual([
		{ fileId: "file_a", occurrences: 1 },
		{ fileId: "file_b", occurrences: 1 },
	]);
	expect(pattern?.exceptions).toEqual([{ fileId: "file_c", reason: exceptionReasons.extra }]);
});

test("matchPatterns matches an insert at the end of a text and two edits at one line", async () => {
	const footer: PatternRule = {
		id: "add-footer",
		version: "1",
		accepts: () => true,
		edits: (oldLines) => [
			{ startLine: oldLines.length + 1, count: 0, lines: ["// footer\n"] },
			{ startLine: 1, count: 1, lines: ["begin();\n"] },
			{ startLine: 1, count: 0, lines: ["// header\n"] },
		],
	};
	const file = changed("a", "start();\nend();\n", "// header\nbegin();\nend();\n// footer\n");

	const [pattern] = await match([file], [footer]);
	expect(pattern?.matches).toEqual([{ fileId: "file_a", occurrences: 3 }]);
});

test("matchPatterns puts every candidate in matches or in exceptions, and no other file", async () => {
	const files = [
		changed("d", old, renamed),
		changed("b", old, old),
		changed("c", "start();\n", "begin();\n"),
		changed("a", old, renamed, { patch: "truncated" }),
		changed("readme", old, renamed, { oldPath: "README.md", newPath: "README.md" }),
	];

	const [pattern] = await match(files);

	expect(pattern?.candidates).toEqual(["file_a", "file_b", "file_c", "file_d"]);
	expect(pattern?.matches.map((entry) => entry.fileId)).toEqual(["file_d"]);
	expect(pattern?.exceptions.map((entry) => entry.fileId)).toEqual(["file_a", "file_b", "file_c"]);
});

test("matchPatterns returns a pattern the contract accepts", async () => {
	const files = [changed("a", old, renamed), changed("b", old, old)];

	const [pattern] = await match(files);

	expect(validate("pattern", pattern)).toEqual({ ok: true, value: pattern });
	expect(pattern).toMatchObject({
		id: "cmp_1/rename-call",
		ruleId: "rename-call",
		ruleVersion: "1",
		comparisonId: "cmp_1",
		manifestDigest: await manifestDigest(
			{ id: "cmp_1/rename-call", ruleId: "rename-call", ruleVersion: "1", comparisonId: "cmp_1" },
			files,
		),
	});
	expect(pattern).not.toHaveProperty("transformation");
});

test("matchPatterns gives a new manifest digest when a candidate's patch changes", async () => {
	const file = changed("a", old, renamed);
	const [before] = await match([file]);
	const [after] = await match([{ ...file, patchDigest: digestOf("8") }]);
	const [same] = await match([file, changed("readme", old, old, { newPath: "README.md" })]);

	expect(after?.manifestDigest).not.toBe(before?.manifestDigest);
	expect(same?.manifestDigest).toBe(before?.manifestDigest);
});

test("matchPatterns excepts a file that was renamed too, unless the rule declares a rename", async () => {
	const moved = { status: "renamed", newPath: "src/new/a.ts" } as const;
	const file = changed("a", old, renamed, moved);
	const edited = changed("b", old, `${renamed}more();\n`, { ...moved, newPath: "src/new/b.ts" });
	const elsewhere = changed("c", old, renamed, { ...moved, newPath: "lib/c.ts" });
	const intoNew: PatternRule = {
		...rename,
		rename: (oldPath, newPath) => newPath === oldPath.replace("src/", "src/new/"),
	};

	expect(await only(file)).toEqual(excepted(file, "renamed"));
	// What the text says comes first, since the new path may be fine.
	expect(await only(edited)).toEqual(excepted(edited, "extra"));
	const [pattern] = await match([file, elsewhere], [intoNew]);
	expect(pattern?.matches).toEqual([{ fileId: "file_a", occurrences: 2 }]);
	expect(pattern?.exceptions).toEqual(excepted(elsewhere, "renamed").exceptions);
});

test("matchPatterns excepts a file whose mode changed too, unless the rule declares a mode", async () => {
	const file = changed("a", old, renamed, { newMode: "100755" });
	const back = changed("b", old, renamed, { oldMode: "100755" });
	const link = changed("c", old, renamed, { newMode: "120000" });
	const fromLink = changed("d", old, renamed, { oldMode: "120000", newMode: "100755" });
	const executable: PatternRule = { ...rename, modeChange: { from: "100644", to: "100755" } };

	expect(await only(file)).toEqual(excepted(file, "mode"));
	const [pattern] = await match([file, back, link, fromLink], [executable]);
	expect(pattern?.matches).toEqual([{ fileId: "file_a", occurrences: 2 }]);
	expect(pattern?.exceptions).toEqual(
		[back, link, fromLink].flatMap((other) => excepted(other, "mode").exceptions),
	);
});

test("matchPatterns counts each time the rule applies in one place", async () => {
	const twice: PatternRule = {
		...rename,
		edits: () => [{ startLine: 1, count: 1, lines: ["b b\n"], occurrences: 2 }],
	};

	const [pattern] = await match([changed("a", "a a\n", "b b\n")], [twice]);
	expect(pattern?.matches).toEqual([{ fileId: "file_a", occurrences: 2 }]);
});

test("matchPatterns returns one pattern for each rule, in the rules' order, and none for no rule", async () => {
	const never: PatternRule = { ...rename, id: "never", accepts: () => false };

	expect(await match([changed("a", old, renamed)], [])).toEqual([]);
	const patterns = await match([changed("a", old, renamed)], [never, rename]);
	expect(patterns.map((pattern) => pattern.ruleId)).toEqual(["never", "rename-call"]);
	expect(patterns[0]).toMatchObject({ candidates: [], matches: [], exceptions: [] });
});

test.each([
	["before the first line", { startLine: 0, count: 1, lines: [] }],
	["past the last line", { startLine: 5, count: 2, lines: [] }],
	["of a negative count", { startLine: 2, count: -1, lines: [] }],
	["at half a line", { startLine: 1.5, count: 1, lines: [] }],
])("matchPatterns throws for a rule's edit %s", async (_, edit) => {
	const broken: PatternRule = { ...rename, edits: () => [edit] };

	await expect(match([changed("a", old, renamed)], [broken])).rejects.toThrow(RangeError);
});
