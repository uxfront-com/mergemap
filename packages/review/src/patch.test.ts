import { validate } from "@mergemap/contracts";
import type { Anchor, FilePatch, LinesTarget, PatchHunk } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { splitLines } from "./digest";
import { changedLinesOf, filePatch, isOnOtherRevision, locate } from "./patch";
import { digestOf, fileChange, objectId, sourceProvider } from "./test-support";

const [oldBlob, newBlob] = [objectId("1"), objectId("2")];

/** The patch of a modified file with these two texts. */
const patchOf = (oldText: string, newText: string): Promise<FilePatch> =>
	filePatch(fileChange("a"), "cmp_1", sourceProvider({ [oldBlob]: oldText, [newBlob]: newText }));

function hunksOf({ content }: FilePatch): Array<PatchHunk> {
	if (content.kind !== "hunks") {
		throw new Error(`The patch is ${content.reason}.`);
	}
	return content.hunks;
}

/** A hunk as Git prints one, with the numbers its header starts with. */
const printed = ({ oldStart, newStart, lines }: PatchHunk): string =>
	[
		`-${oldStart} +${newStart}\n`,
		...lines.map(({ kind, text }) => `${{ context: " ", added: "+", removed: "-" }[kind]}${text}`),
	].join("");

const numbered = (count: number): Array<string> =>
	Array.from({ length: count }, (_, index) => `line ${index + 1}\n`);

/** Lines 1 to `count`, with some replaced by their number. */
const edited = (count: number, edits: Record<number, string>): string =>
	numbered(count)
		.map((line, index) => edits[index + 1] ?? line)
		.join("");

test("a hunk has three lines of context on each side, and its first line's two numbers", async () => {
	const patch = await patchOf(edited(20, {}), edited(20, { 10: "ten\nand a half\n" }));

	expect(patch).toMatchObject({
		comparisonId: "cmp_1",
		fileId: "file_a",
		patchDigest: digestOf("3"),
	});
	expect(hunksOf(patch).map(printed)).toEqual([
		"-7 +7\n line 7\n line 8\n line 9\n-line 10\n+ten\n+and a half\n line 11\n line 12\n line 13\n",
	]);
	expect(changedLinesOf(patch)).toEqual({ added: 2, removed: 1 });
	expect(validate("file-patch", patch)).toEqual({ ok: true, value: patch });
});

test("changes share a hunk when their context meets, and have one each when a line is between", async () => {
	const edits = (second: number) => edited(30, { 5: "five\n", [second]: "" });
	const near = hunksOf(await patchOf(edited(30, {}), edits(12)));
	const far = hunksOf(await patchOf(edited(30, {}), edits(13)));

	expect(near.map(({ oldStart, newStart, lines }) => [oldStart, newStart, lines.length])).toEqual([
		[2, 2, 15],
	]);
	expect(far.map(({ oldStart, newStart, lines }) => [oldStart, newStart, lines.length])).toEqual([
		[2, 2, 8],
		[10, 10, 7],
	]);
});

test("a later hunk's numbers count what the earlier ones added and removed", async () => {
	const hunks = hunksOf(
		await patchOf(edited(40, {}), edited(40, { 2: "two\nmore\nmore\n", 20: "", 35: "x\n" })),
	);
	expect(hunks.map(({ oldStart, newStart }) => [oldStart, newStart])).toEqual([
		[1, 1],
		[17, 19],
		[32, 33],
	]);
});

test("a side with no text starts at line 1, whether the file is new, removed or empty", async () => {
	const sources = sourceProvider({ [oldBlob]: "a\nb\n", [newBlob]: "a\nb\n", [objectId("3")]: "" });
	const missing = { status: "added", oldPath: null, oldBlob: null, oldMode: null } as const;
	const gone = { status: "removed", newPath: null, newBlob: null, newMode: null } as const;

	const added = await filePatch(fileChange("a", missing), "cmp_1", sources);
	const removed = await filePatch(fileChange("a", gone), "cmp_1", sources);
	const emptied = await filePatch(fileChange("a", { newBlob: objectId("3") }), "cmp_1", sources);

	expect(hunksOf(added).map(printed)).toEqual(["-1 +1\n+a\n+b\n"]);
	expect(hunksOf(removed).map(printed)).toEqual(["-1 +1\n-a\n-b\n"]);
	expect(hunksOf(emptied).map(printed)).toEqual(["-1 +1\n-a\n-b\n"]);
	expect(changedLinesOf(added)).toEqual({ added: 2, removed: 0 });
	const emptyFile = fileChange("a", { ...missing, newBlob: objectId("3") });
	expect(hunksOf(await filePatch(emptyFile, "cmp_1", sources))).toEqual([]);
});

test("a missing final newline and a Windows line ending both show", async () => {
	expect(hunksOf(await patchOf("a\nb\n", "a\r\nb")).map(printed)).toEqual([
		"-1 +1\n-a\n-b\n+a\r\n+b",
	]);
});

test("the same text on both sides has no hunk, and counts no line", async () => {
	const patch = await patchOf("a\nb", "a\nb");
	expect(patch.content).toEqual({ kind: "hunks", hunks: [] });
	expect(changedLinesOf(patch)).toEqual({ added: 0, removed: 0 });
});

/** One side of a text put back together: the lines before and between hunks come from the text. */
function sideOf(hunks: Array<PatchHunk>, side: "old" | "new", text: string): string {
	const lines = splitLines(text);
	const left = side === "old" ? "added" : "removed";
	const parts: Array<string> = [];
	for (const hunk of hunks) {
		const start = side === "old" ? hunk.oldStart : hunk.newStart;
		parts.push(
			...lines.slice(parts.length, start - 1),
			...hunk.lines.filter(({ kind }) => kind !== left).map((line) => line.text),
		);
	}
	return [...parts, ...lines.slice(parts.length)].join("");
}

test("the hunks give both texts back exactly, over many made-up pairs", async () => {
	let seed = 7;
	const random = (below: number): number => {
		seed = (seed * 48_271) % 2_147_483_647;
		return seed % below;
	};
	const pieces = ["a\n", "b\n", "\n", "a\r\n", "c\n", " \n", "\u2028\n"];
	const text = (): string =>
		Array.from({ length: random(40) }, () => pieces[random(pieces.length)]).join("") +
		["", "end", "\r"][random(3)];
	for (let pair = 0; pair < 2000; pair += 1) {
		const [before, after] = [text(), text()];
		const hunks = hunksOf(await patchOf(before, after));
		expect(sideOf(hunks, "old", before)).toBe(before);
		expect(sideOf(hunks, "new", after)).toBe(after);
	}
});

test("past the edit limit the whole file is one removed and one added block", async () => {
	const rewrite = (count: number): string =>
		edited(9000, Object.fromEntries(numbered(count).map((_, index) => [index + 1, `${index}\n`])));

	const within = await patchOf(edited(9000, {}), rewrite(2500));
	expect(hunksOf(within)[0]?.lines).toHaveLength(5003);
	expect(changedLinesOf(within)).toEqual({ added: 2500, removed: 2500 });

	// One more added line is one edit over the limit.
	const longer = `${rewrite(2500)}one more\n`;
	const past = await patchOf(edited(9000, {}), longer);
	const [hunk, ...others] = hunksOf(past);
	expect(others).toEqual([]);
	expect(hunk).toMatchObject({ oldStart: 1, newStart: 1 });
	expect(hunk?.lines.map(({ kind }) => kind)).toEqual([
		...Array.from({ length: 9000 }, () => "removed"),
		...Array.from({ length: 9001 }, () => "added"),
	]);
	expect(hunk?.lines.map((line) => line.text).join("")).toBe(edited(9000, {}) + longer);
});

test.each(["truncated", "binary", "inaccessible"] as const)(
	"C3: a %s patch says so and reads no text",
	async (reason) => {
		const unread = {
			text: async () => {
				throw new Error("The text was read.");
			},
		};
		const patch = await filePatch(fileChange("a", { patch: reason }), "cmp_1", unread);
		expect(patch.content).toEqual({ kind: "unavailable", reason });
		expect(changedLinesOf(patch)).toBeUndefined();
		expect(validate("file-patch", patch).ok).toBe(true);
	},
);

test.each([
	["old", { [newBlob]: "a\n" }],
	["new", { [oldBlob]: "a\n" }],
])("C3: a complete patch whose %s blob nobody can read is inaccessible", async (_, texts) => {
	const patch = await filePatch(fileChange("a"), "cmp_1", sourceProvider(texts));
	expect(patch.content).toEqual({ kind: "unavailable", reason: "inaccessible" });
	expect(changedLinesOf(patch)).toBeUndefined();
});

test("a provider that fails to read a blob fails the patch", async () => {
	const failing = { text: () => Promise.reject(new Error("The network is down.")) };
	await expect(filePatch(fileChange("a"), "cmp_1", failing)).rejects.toThrow(
		"The network is down.",
	);
});

const anchorAt = (
	blob: string,
	side: LinesTarget["side"],
	startLine: number,
	endLine = startLine,
): Anchor => ({
	comparisonId: "cmp_1",
	fileId: "file_a",
	blob,
	state: "current",
	target: { kind: "lines", side, startLine, endLine, contextDigest: digestOf("4") },
});

/** Hunks at old lines 7 to 13 and 27 to 33, which are new lines 7 to 14 and 28 to 33. */
const twoHunks = () => patchOf(edited(40, {}), edited(40, { 10: "ten\nand a half\n", 30: "" }));

test("locate gives an anchor's line on its own side, up to the last line of context", async () => {
	const patch = await twoHunks();
	const at = (side: "old" | "new", line: number) =>
		locate(patch, fileChange("a"), anchorAt(side === "old" ? oldBlob : newBlob, side, line));
	const shown = (side: "old" | "new") =>
		Array.from({ length: 41 }, (_, index) => index + 1).filter(
			(line) => at(side, line).at === "lines",
		);

	expect(shown("old")).toEqual([7, 8, 9, 10, 11, 12, 13, 27, 28, 29, 30, 31, 32, 33]);
	expect(shown("new")).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 28, 29, 30, 31, 32, 33]);
	expect(at("new", 11)).toEqual({ at: "lines", side: "new", startLine: 11, endLine: 11 });
	expect(at("new", 20)).toEqual({ at: "not-in-change" });
});

test("locate gives the part of a range that shows", async () => {
	const patch = await twoHunks();
	const range = (start: number, end: number) =>
		locate(patch, fileChange("a"), anchorAt(newBlob, "new", start, end));

	expect(range(1, 8)).toEqual({ at: "lines", side: "new", startLine: 7, endLine: 8 });
	expect(range(12, 29)).toEqual({ at: "lines", side: "new", startLine: 12, endLine: 29 });
	expect(range(14, 27)).toEqual({ at: "lines", side: "new", startLine: 14, endLine: 14 });
	expect(range(15, 27)).toEqual({ at: "not-in-change" });
});

test("locate never places an anchor of another blob, even at a line the patch shows", async () => {
	const patch = await twoHunks();
	const file = fileChange("a");
	const other = { at: "other-revision" };

	expect(locate(patch, file, anchorAt(objectId("9"), "new", 10))).toEqual(other);
	// The right blob on the wrong side is another revision too.
	expect(locate(patch, file, anchorAt(oldBlob, "new", 10))).toEqual(other);
	expect(locate(patch, file, anchorAt(newBlob, "old", 10))).toEqual(other);
	const added = fileChange("a", { oldBlob: null });
	expect(locate(patch, added, anchorAt(oldBlob, "old", 10))).toEqual(other);
});

const onFile = (blob: string): Anchor => ({
	...anchorAt(blob, "new", 1),
	target: { kind: "file" },
});

test("locate places a whole-file anchor on either blob of the file, and on no other", async () => {
	const patch = await twoHunks();
	expect(locate(patch, fileChange("a"), onFile(oldBlob))).toEqual({ at: "file" });
	expect(locate(patch, fileChange("a"), onFile(newBlob))).toEqual({ at: "file" });
	expect(locate(patch, fileChange("a"), onFile(objectId("9")))).toEqual({ at: "other-revision" });
});

test("an anchor is on another revision when its blob isn't its own side's, whatever its line", () => {
	const file = fileChange("a");
	const others = [
		anchorAt(objectId("9"), "new", 10),
		anchorAt(oldBlob, "new", 10),
		onFile(objectId("9")),
	];
	expect(others.map((anchor) => isOnOtherRevision(file, anchor))).toEqual([true, true, true]);
	const here = [anchorAt(newBlob, "new", 999), anchorAt(oldBlob, "old", 10), onFile(oldBlob)];
	expect(here.map((anchor) => isOnOtherRevision(file, anchor))).toEqual([false, false, false]);
});

test("locate finds no line in a patch with no text, or on a side the hunk adds nothing to", async () => {
	const file = fileChange("a", { patch: "binary" });
	const patch = await filePatch(file, "cmp_1", sourceProvider({}));
	expect(locate(patch, file, anchorAt(newBlob, "new", 1))).toEqual({ at: "not-in-change" });

	const emptied = await patchOf("a\nb\n", "");
	expect(locate(emptied, fileChange("a"), anchorAt(newBlob, "new", 1))).toEqual({
		at: "not-in-change",
	});
});
