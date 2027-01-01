import { validate } from "@mergemap/contracts";
import type { FileChange, Pattern, PatternTransformation } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { sha256 } from "./digest";
import { exceptionReasons } from "./patterns";
import { findPatterns, ruleFor } from "./rules";
import { blobId, comparison, fileChange, sourceProvider } from "./test-support";

type Row = [oldText: string, newText: string, fields?: Partial<FileChange>];

/** Finds the patterns of a comparison, whose files are named `a`, `b` and so on. */
async function found(rows: Array<Row>, isReversed = false): Promise<Array<Pattern>> {
	const texts: Record<string, string> = {};
	const files = rows.map(([oldText, newText, fields], index) => {
		const [oldBlob, newBlob] = [blobId(2 * index + 1), blobId(2 * index + 2)];
		texts[oldBlob] = oldText;
		texts[newBlob] = newText;
		return fileChange(String.fromCodePoint(97 + index), { oldBlob, newBlob, ...fields });
	});
	const given = isReversed ? [...files].reverse() : files;
	const patterns = await findPatterns(comparison, given, sourceProvider(texts));
	for (const pattern of patterns) {
		expect(validate("pattern", pattern)).toEqual({ ok: true, value: pattern });
		const listed = [...pattern.matches, ...pattern.exceptions].map(({ fileId }) => fileId);
		expect(listed.sort()).toEqual(pattern.candidates);
	}
	return patterns;
}

/** A pattern as its edit, its matches with their counts, and its exceptions with their reasons. */
const summaryOf = ({ transformation, matches, exceptions }: Pattern) => ({
	edit: transformation,
	matches: Object.fromEntries(
		matches.map(({ fileId, occurrences }) => [fileId.replace("file_", ""), occurrences]),
	),
	exceptions: Object.fromEntries(
		exceptions.map(({ fileId, reason }) => [fileId.replace("file_", ""), reason]),
	),
});
const summary = async (rows: Array<Row>) => (await found(rows)).map(summaryOf);

const replace = (from: string, to: string) => ({ kind: "replace-text", from, to });
const letters = ["a", "b", "c", "d", "e"];
/** The same line in each of some files, with its own line around it. */
const inEach = (count: number, oldLine: string, newLine: string): Array<Row> =>
	letters
		.slice(0, count)
		.map((name) => [`start ${name};\n${oldLine}\n`, `start ${name};\n${newLine}\n`]);

test("a replaced text is found with the context that every edit shares", async () => {
	expect(await summary(inEach(3, 'import x from "./old";', 'import x from "./new";'))).toEqual([
		{
			edit: replace('import x from "./old";', 'import x from "./new";'),
			matches: { a: 1, b: 1, c: 1 },
			exceptions: {},
		},
	]);
	const calls = ["one(oldClock, 1)", "two(oldClock, 2)", "three(oldClock, 3)"];
	const rows = calls.map((line): Row => [`${line}\n`, `${line.replace("old", "new")}\n`]);
	expect((await summary(rows))[0]?.edit).toEqual(replace("(oldClock, ", "(newClock, "));
});

test("two matches are no group, and three are", async () => {
	expect(await found(inEach(2, "old();", "new();"))).toEqual([]);
	expect(await found(inEach(3, "old();", "new();"))).toHaveLength(1);
	expect(await found([])).toEqual([]);
});

test("a text that is part of a longer word is no place for the edit", async () => {
	const rows: Array<Row> = letters.map((name) => [
		`${name}(clock, clockwise, clock_id);\n`,
		`${name}(timer, clockwise, clock_id);\n`,
	]);
	expect(await summary([...rows, ["clockwise;\n", "anticlockwise;\n"]])).toEqual([
		{
			edit: replace("(clock, clockwise, clock_id);", "(timer, clockwise, clock_id);"),
			matches: { a: 1, b: 1, c: 1, d: 1, e: 1 },
			exceptions: {},
		},
	]);
	// With nothing shared around it, only the word itself is left.
	const alone: Array<Row> = ["(clock)", "[clock]", "{clock}"].map((line) => [
		`${line} clockwise\n`,
		`${line.replace("clock", "timer")} clockwise\n`,
	]);
	expect(await summary(alone)).toEqual([
		{ edit: replace("clock", "timer"), matches: { a: 1, b: 1, c: 1 }, exceptions: {} },
	]);
});

test("a dotted number is one word, so versions that differ are different edits", async () => {
	const versions = ["8.4.3", "1.0.3", "v2.7.3"];
	const rows = versions.map((version): Row => [
		`"${version}"\n`,
		`"${version.replace(/3$/, "4")}"\n`,
	]);
	expect(await found(rows)).toEqual([]);
	expect((await summary(inEach(3, "v8.4.3", "v8.4.4")))[0]?.edit).toEqual(
		replace("v8.4.3", "v8.4.4"),
	);
});

/** Three files with one line, which each ends in its own number. */
const numbered = (oldText: string, newText: string) =>
	["1", "2", "3"].map((n): Row => [`${oldText}${n}\n`, `${newText}${n}\n`]);

test("a deleted word, an added word and an emptied line are each an edit", async () => {
	expect((await summary(numbered("export async f", "export f")))[0]?.edit).toEqual(
		replace("export async ", "export "),
	);
	expect((await summary(numbered("let a, n", "let a, b, n")))[0]?.edit).toEqual(
		replace("let a, ", "let a, b, "),
	);
	expect((await summary(inEach(3, "debugger;", "")))[0]?.edit).toEqual(replace("debugger;", ""));
});

test("a text that is replaced several times in a line counts each time", async () => {
	const rows: Array<Row> = ["1", "2", "3"].map((n) => [
		`f${n}(old, other, old);\n`,
		`f${n}(new, other, new);\n`,
	]);
	expect(await summary(rows)).toEqual([
		{ edit: replace("old", "new"), matches: { a: 2, b: 2, c: 2 }, exceptions: {} },
	]);
});

test("a context that is different in one file doesn't split the group", async () => {
	const rows = inEach(4, "use(old);", "use(new);");
	expect(await summary([...rows, ["[old]\n", "[new]\n"]])).toEqual([
		{
			edit: replace("old", "new"),
			matches: { a: 1, b: 1, c: 1, d: 1, e: 1 },
			exceptions: {},
		},
	]);
});

test("the nearest context tells two places of a word apart", async () => {
	// `old` alone would change `[old]` too, and no longer context is shared.
	const rows = ["1", "2", "3"].map((n): Row => [`${n}(old)${n} [old]\n`, `${n}(new)${n} [old]\n`]);
	expect(await summary(rows)).toEqual([
		{ edit: replace("(old)", "(new)"), matches: { a: 1, b: 1, c: 1 }, exceptions: {} },
	]);
});

/** A line whose `[old]` stays as it is, so `old` alone is no edit of it. The tenth has another context. */
const callOf = (index: number, word: string) =>
	index === 9 ? `<${word}> [old]\n` : `${index} run(call(${word})) ${index} [old]\n`;

test("a context that nine edits of ten share is kept, and the tenth stays out", async () => {
	const rows = Array.from({ length: 10 }, (_, index): Row => [
		callOf(index, "old"),
		callOf(index, "new"),
	]);
	const [{ edit, matches } = {}] = await summary(rows);
	expect(edit).toEqual(replace(" run(call(old)) ", " run(call(new)) "));
	expect(Object.keys(matches ?? {})).toHaveLength(9);
});

test("of two texts that match the same files, the longer one is the edit", async () => {
	const rows = ["1", "2", "3"].map((n): Row => [`${n}(old)${n}\n`, `${n}(new)${n}\n`]);
	const others = ["4", "5"].map((n): Row => [`${n}[old]${n}\nend\n`, `${n}[new]${n}\nend\nmore\n`]);
	expect(await summary([...rows, ...others])).toEqual([
		{ edit: replace("(old)", "(new)"), matches: { a: 1, b: 1, c: 1 }, exceptions: {} },
	]);
});

test("the group with the most matches comes first, whatever order the files come in", async () => {
	// More files hold `old`, and fewer of them change by that alone.
	const some = ["1", "2", "3", "4", "5"].map((n, index): Row => [
		`${n}(old)${n}\nend\n`,
		`${n}(new)${n}\nend\n${index > 2 ? "more\n" : ""}`,
	]);
	const most = ["1", "2", "3", "4"].map((n): Row => [`${n}<left>${n}\n`, `${n}<right>${n}\n`]);
	const rows = [...some, ...most, logOf("disk", "net"), logOf("memory"), logOf("io")];

	const patterns = await found(rows);

	expect(patterns.map(({ matches }) => matches.length)).toEqual([4, 3, 3]);
	expect(await found(rows, true)).toEqual(patterns);
});

const many = (word: string) =>
	Array.from({ length: 250 }, (_, index) => `${word}${index};\n`).join("");

test("the search ends once it has tried 200 edits", async () => {
	// Each of these repeats in four files, and none of them is a file's whole change.
	const busy = letters
		.slice(0, 4)
		.map((name): Row => [`${many("old")}${name}1\n`, `${many("new")}${name}2\n`]);
	const plain = inEach(3, "use(left);", "use(right);");
	expect(await found(plain)).toHaveLength(1);
	expect(await found([...busy, ...plain])).toEqual([]);
});

test("files that one group leaves over can share an edit of their own", async () => {
	const rows = [
		...["1", "2", "3", "4"].map((n): Row => [`${n}(old)${n} [old]\n`, `${n}(new)${n} [old]\n`]),
		...["1", "2", "3"].map((n): Row => [`${n}(old)${n} [old]\n`, `${n}(old)${n} [new]\n`]),
	];
	const edits = (await summary(rows)).map(({ edit, matches }) => [edit, Object.keys(matches)]);
	expect(edits).toEqual([
		[replace("(old)", "(new)"), ["a", "b", "c", "d"]],
		[replace(" [old]", " [new]"), ["e", "f", "g"]],
	]);
});

test("a file is in one group at most, and no near-match of the group that it would fit too", async () => {
	const wide = inEach(4, "call(old);", "call(new);");
	const others = ["1", "2", "3"].map((n): Row => [`${n}[old]${n}\n`, `${n}[new]${n}\n`]);
	const patterns = await found([...wide, ...others]);
	const matched = patterns.flatMap(({ matches }) => matches.map(({ fileId }) => fileId));
	expect(new Set(matched).size).toBe(matched.length);
	expect(matched).toHaveLength(7);
	expect(patterns.flatMap(({ exceptions }) => exceptions)).toEqual([]);
});

/** A log whose warnings each gain a note, as `insert-lines` has to find it. */
const log = (codes: Array<string>, noted: boolean) =>
	[
		"begin",
		...codes.flatMap((code) => [
			`[${code}] failed at step ${code.length + 3}`,
			...(noted ? [`> read errors/${code}`, ""] : []),
		]),
		"end",
	]
		.map((line) => `${line}\n`)
		.join("");
const logOf = (...codes: Array<string>): Row => [log(codes, false), log(codes, true)];

test("lines that go in after each line of one form are found, with what they repeat of it", async () => {
	const rows = [logOf("disk", "net"), logOf("memory"), logOf("io"), logOf("cpu")];
	expect(await summary(rows)).toEqual([
		{
			edit: {
				kind: "insert-lines",
				after: [{ text: "[" }, { value: 0 }, { text: "] failed at step " }, { value: 1 }],
				lines: [[{ text: "> read errors/" }, { value: 0 }], []],
			},
			matches: { a: 2, b: 1, c: 1, d: 1 },
			exceptions: {},
		},
	]);
});

test("inserted lines with one wrong note, one place left out or one more line stay out", async () => {
	const rows = [logOf("disk", "net"), logOf("memory"), logOf("io"), logOf("cpu")];
	const [before] = logOf("fan");
	const wrong: Row = [before, log(["fan"], true).replace("errors/fan", "errors/disk")];
	const [twoBefore] = logOf("fan", "bus");
	const half: Row = [twoBefore, log(["fan", "bus"], true).replace("> read errors/bus\n\n", "")];
	const more: Row = [before, `${log(["fan"], true)}more\n`];

	const [pattern] = await summary([...rows, wrong, half, more]);
	expect(pattern?.matches).toEqual({ a: 2, b: 1, c: 1, d: 1 });
	expect(pattern?.exceptions).toEqual({
		e: exceptionReasons.extra,
		f: exceptionReasons.partial,
		g: exceptionReasons.extra,
	});
});

test("a text that most of the lines above share doesn't keep the others out", async () => {
	// Three of the five codes are as long, so their lines name the same step.
	const codes = ["fan", "bus", "cpu", "memory", "io"];
	const [pattern] = await summary(codes.map((code) => logOf(code)));
	expect(pattern?.matches).toEqual({ a: 1, b: 1, c: 1, d: 1, e: 1 });
});

const noted = (code: string): Row => [`err ${code}\n`, `err ${code}\nsee ${code}\n`];

test("files of one edit aren't taken again by a wider edit that explains them too", async () => {
	const rows = [...Array.from({ length: 4 }, () => noted("disk")), ...["1", "2", "3"].map(noted)];
	const groups = (await summary(rows)).map(({ edit, matches, exceptions }) => ({
		after: edit?.kind === "insert-lines" && edit.after,
		matches: Object.keys(matches),
		exceptions,
	}));
	expect(groups).toEqual([
		{ after: [{ text: "err disk" }], matches: ["a", "b", "c", "d"], exceptions: {} },
		{ after: [{ text: "err " }, { value: 0 }], matches: ["e", "f", "g"], exceptions: {} },
	]);
});

/** A line of as many digits as it's given, which are others in each file. */
const digitsOf = (count: number, file: number) =>
	Array.from({ length: count }, (_, at) => (file * 7 + at * 3 + ((file * at) % 5)) % 10).join(",");

/** Three files with a line of digits, and what is added under it. */
const under = (count: number, added: string) =>
	[0, 1, 2].map((file): Row => [
		`${digitsOf(count, file)}\n`,
		`${digitsOf(count, file)}\n${added}`,
	]);

test("lines under one where more than 20 parts vary are no edit, however many they are", async () => {
	expect(await found(under(20, "new\n"))).toHaveLength(1);
	expect(await found(under(40, "new\n"))).toEqual([]);

	const wide = `${Array.from({ length: 900 }, (_, at) => at % 10).join(";")}\n`;
	const start = performance.now();
	expect(await found(under(900, wide.repeat(300)))).toEqual([]);
	// It took more than 20 seconds when each part was compared with every other one.
	expect(performance.now() - start).toBeLessThan(5000);
});

/** The edit found when a line goes in after this one in each file. */
const editAfter = async (line: string) =>
	(
		await summary(letters.map((name) => [`${name};\n${line}\n`, `${name};\n${line}\nnew line\n`]))
	)[0]?.edit;

test("the same new lines go in after a fixed line, and after a blank one", async () => {
	const lines = [[{ text: "new line" }]];
	expect(await editAfter("fixed 1")).toEqual({
		kind: "insert-lines",
		after: [{ text: "fixed 1" }],
		lines,
	});
	expect(await editAfter("")).toEqual({ kind: "insert-lines", after: [], lines });
});

test("edits that no kind can say give no group", async () => {
	// Removed lines, lines at the very top, more lines than there were, and another last line break.
	expect(await found(inEach(3, "gone();\nend", "end"))).toEqual([]);
	expect(await found(letters.map((name): Row => [`${name}\n`, `top\n${name}\n`]))).toEqual([]);
	expect(await found(inEach(3, "one();", "two();\nthree();"))).toEqual([]);
	expect(await found(letters.map((name): Row => [`${name}\nend`, `${name}\nend\n`]))).toEqual([]);
	// Inserted lines that have nothing in common but their shape.
	expect(
		await found(letters.map((name, index): Row => [`x\n`, `x\n${name}${index}${name}\n`])),
	).toEqual([]);
});

test("an added and a removed file make no group, and a removed one can be an exception", async () => {
	const rows = inEach(3, "use(old);", "use(new);");
	const none = { oldBlob: null, oldPath: null, oldMode: null, status: "added" } as const;
	const added = letters.map((): Row => ["", "use(new);\n", none]);
	expect(await found(added)).toEqual([]);
	const gone = { newBlob: null, newPath: null, newMode: null, status: "removed" } as const;
	expect((await summary([...rows, ["use(old);\n", "", gone], ...added]))[0]?.exceptions).toEqual({
		d: exceptionReasons.extra,
	});
});

test("a file that can't be read whole is an exception when it looks like a match", async () => {
	const rows = inEach(3, "use(old);", "use(new);");
	const truncated = { patch: "truncated", coverage: "partial" } as const;
	const at = (path: string) => ({ ...truncated, oldPath: path, newPath: path });
	const [pattern] = await summary([
		...rows,
		["", "", truncated],
		["", "", at("docs/guide.md")],
		["", "", at("src.ts/Makefile")],
		["", "", { ...truncated, oldBlob: null, oldPath: null, oldMode: null, status: "added" }],
	]);
	expect(pattern?.exceptions).toEqual({ d: exceptionReasons.incomplete });
});

test("a file with another edit beside the repeated one stays out, and the edit is still found", async () => {
	const rows = inEach(4, "use(old);", "use(new);");
	const extra = rows.map(([before, after], index): Row =>
		index === 0 ? [before, after.replace("start", "begin")] : [before, after],
	);
	expect(await summary(extra)).toEqual([
		{
			edit: replace("use(old);", "use(new);"),
			matches: { b: 1, c: 1, d: 1 },
			exceptions: { a: exceptionReasons.extra },
		},
	]);
});

test("a review has 50 groups at most, and the largest come first", async () => {
	const rows = Array.from({ length: 60 }, (_, edit) =>
		Array.from({ length: edit === 59 ? 4 : 3 }, (): Row => [`word${edit};\n`, `other${edit};\n`]),
	).flat();
	const patterns = await found(rows);
	expect(patterns).toHaveLength(50);
	expect(patterns.map(({ matches }) => matches.length)).toEqual([4, ...Array(49).fill(3)]);
	expect(new Set(patterns.map(({ id }) => id)).size).toBe(50);
	expect(new Set(patterns.map(({ manifestDigest }) => manifestDigest)).size).toBe(50);
});

test("a line that a tool wrote is no source of an edit, and is still proved", async () => {
	const long = "x ".repeat(1500);
	expect(await found(inEach(3, `${long}old`, `${long}new`))).toEqual([]);
	const [pattern] = await summary([
		...inEach(3, "use(old);", "use(new);"),
		[`${long}use(old);\n`, `${long}use(new);\n`],
	]);
	expect(pattern?.matches).toEqual({ a: 1, b: 1, c: 1, d: 1 });
});

test("an emoji, an accent and a carriage return are kept whole", async () => {
	const rows = ["1", "2", "3"].map((n): Row => [`\u{1F600}é ${n}\r\n`, `\u{1F680}é ${n}\r\n`]);
	expect((await summary(rows))[0]?.edit).toEqual(replace("\u{1F600}é ", "\u{1F680}é "));
});

// What each version of a kind does to fixed texts, as a digest. When this fails, the kind behaves
// in another way: raise its version in `rules.ts` and add a line here. Never change a line.
const behaviors: Record<PatternTransformation["kind"], Record<string, string>> = {
	"replace-text": {
		"1": "sha256:f22cc73c526fe114a658f0c61b3e58eff06cd54daecf97ddb1c4d94c612209d3",
	},
	"insert-lines": {
		"1": "sha256:cbaddbf367af1ec9015b0dc00db98e69fa9204114bb0dd782b18594dd770e67a",
	},
};

const probes: Record<PatternTransformation["kind"], Array<PatternTransformation>> = {
	"replace-text": [
		{ kind: "replace-text", from: "old", to: "new" },
		{ kind: "replace-text", from: "(old, ", to: "(" },
		{ kind: "replace-text", from: "4.3", to: "4.4" },
		{ kind: "replace-text", from: "old old", to: "old" },
	],
	"insert-lines": [
		{
			kind: "insert-lines",
			after: [{ text: "warning " }, { value: 0 }, { text: ":" }, { value: 1 }],
			lines: [[{ text: "see " }, { value: 1 }, { text: "/" }, { value: 0 }], []],
		},
		{
			kind: "insert-lines",
			after: [{ value: 0 }, { text: "=" }, { value: 0 }],
			lines: [[{ value: 0 }]],
		},
		{ kind: "insert-lines", after: [], lines: [[{ text: "after a blank line" }]] },
	],
};
const probeTexts = [
	"old(old, old_1, older, old);\n",
	"old old old old\n",
	"v4.3 4.3 1.4.3 4.3.1 x.4.3 4.3\n",
	"Old bold o\u0301ld old",
	"\n",
	"warning a:1\n",
	"warning 7:b\n",
	"warning a:1 \n",
	"warnings a:1\n",
	"warning ab1:1\n",
	"a=a\n",
	"a=b\n",
	"\r\n",
	"",
	"warning z:9",
];

test.each(["replace-text", "insert-lines"] as const)(
	"%s behaves as its version says",
	async (kind) => {
		const results = probes[kind].map((transformation) => {
			const rule = ruleFor(transformation);
			return probeTexts.map((text) => rule.edits([text]));
		});
		const digest = await sha256(JSON.stringify(results));
		const [probe] = probes[kind];
		const version = probe && ruleFor(probe).version;
		expect({ version, digest }).toEqual({ version, digest: behaviors[kind][version ?? ""] });
	},
);
