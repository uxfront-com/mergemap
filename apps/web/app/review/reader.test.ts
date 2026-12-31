import type { Anchor, FileChange, FilePatch, LinesTarget } from "@mergemap/contracts";
import { filePatch } from "@mergemap/review";
import { expect, test } from "vitest";

import { codeHunks, patchMessage } from "./code-lines";
import { withResolved } from "./notes";
import { placeNotes } from "./placement";
import { citedPlaces, citedText, linesOn, lineText } from "./places";
import { madeUpReview } from "./test-support";

// What the code diff shows: its lines, its words for a patch with none, and where notes go.

const oldBlob = "a".repeat(40);
const newBlob = "b".repeat(40);
const [made] = madeUpReview().manifest.files;
if (made === undefined) {
	throw new Error("The made-up review has no file.");
}
const file: FileChange = { ...made, oldPath: "a.ts", oldBlob, status: "modified" };

const patchOf = (before: string, after: string, change = file): Promise<FilePatch> =>
	filePatch(change, "cmp_1", { text: async (blob) => (blob === oldBlob ? before : after) });
const linesOf = ({ content }: FilePatch) =>
	content.kind === "hunks" ? codeHunks(content.hunks) : [];

test.each([
	["truncated", "Part of this diff is missing, so it isn't shown."],
	["binary", "This is a binary file."],
	["inaccessible", "The text of this file isn't available."],
] as const)("C3: a patch that is %s says so", async (patch, message) => {
	expect(patchMessage(await patchOf("", "", { ...file, patch }))).toBe(message);
});

test("C3: a patch with no change of text says what changed, and one with lines says nothing", async () => {
	expect(patchMessage(await patchOf("a\n", "a\n"))).toBe("Only the path or the mode changed.");
	expect(patchMessage(await patchOf("a\n", "b\n"))).toBeUndefined();
});

const numbered = (from: number, to: number) =>
	Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}\n`).join("");

test("each line has its numbers and its sign, and a gap says how many lines it leaves out", async () => {
	const before = numbered(1, 40);
	const after = before.replace("line 10\n", "ten\nmore\n").replace("line 30\n", "");
	const [first, second] = linesOf(await patchOf(before, after));
	expect(first?.skipped).toBe(6);
	expect(
		first?.lines.map(({ sign, oldNumber, newNumber, text }) => [sign, oldNumber, newNumber, text]),
	).toEqual([
		["", 7, 7, "line 7"],
		["", 8, 8, "line 8"],
		["", 9, 9, "line 9"],
		["−", 10, undefined, "line 10"],
		["+", undefined, 10, "ten"],
		["+", undefined, 11, "more"],
		["", 11, 12, "line 11"],
		["", 12, 13, "line 12"],
		["", 13, 14, "line 13"],
	]);
	// The new side goes on at 15, and the next hunk starts at 28.
	expect(second?.skipped).toBe(13);
	expect(first?.lines[3]?.at).toEqual({ side: "old", number: 10 });
	expect(first?.lines[0]?.at).toEqual({ side: "new", number: 7 });
	expect(first?.lines[6]?.names).toEqual(["old-11", "new-12"]);
});

test("a line whose ending alone changed says which ending it has", async () => {
	const [hunk] = linesOf(await patchOf("a\r\nsame\r\nend", "a\nsame\r\nend\n"));
	expect(hunk?.lines.map(({ sign, text, ending }) => [sign, text, ending])).toEqual([
		["−", "a", "Windows line break"],
		["+", "a", undefined],
		["", "same", undefined],
		["−", "end", "No line break at the end"],
		["+", "end", undefined],
	]);
});

const onLines = (
	side: LinesTarget["side"],
	startLine: number,
	endLine: number,
	blob?: string,
): Anchor => ({
	comparisonId: "cmp_1",
	fileId: file.fileId,
	blob: blob ?? (side === "old" ? oldBlob : newBlob),
	state: "current",
	target: { kind: "lines", side, startLine, endLine, contextDigest: `sha256:${"0".repeat(64)}` },
});

test("a note goes below its last line, and one with no line here goes on top with the reason", async () => {
	const patch = await patchOf(numbered(1, 40), numbered(1, 40).replace("line 10\n", "ten\n"));
	const { top, below } = placeNotes(patch, file, [
		{ item: "whole file", anchor: { ...onLines("new", 1, 1), target: { kind: "file" } } },
		{ item: "old", anchor: onLines("old", 10, 10) },
		{ item: "range", anchor: onLines("new", 9, 10) },
		{ item: "same line", anchor: onLines("new", 10, 10) },
		{ item: "far", anchor: onLines("new", 30, 30) },
		{ item: "other", anchor: onLines("new", 10, 10, "c".repeat(40)) },
	]);
	expect([...below]).toEqual([
		["old-10", ["old"]],
		["new-10", ["range", "same line"]],
	]);
	expect(top).toEqual([
		{ item: "whole file" },
		{ item: "far", message: "This line isn't part of this change." },
		{ item: "other", message: "This is on another revision of the file." },
	]);
});

test("C3: with no text, a note says nothing of its line, and still names another revision", async () => {
	const patch = await patchOf("", "", { ...file, patch: "binary" });
	const { top } = placeNotes(patch, file, [
		{ item: "here", anchor: onLines("new", 10, 10) },
		{ item: "other", anchor: onLines("new", 10, 10, "c".repeat(40)) },
	]);
	expect(top).toEqual([
		{ item: "here" },
		{ item: "other", message: "This is on another revision of the file." },
	]);
});

test("a cited line of an unchanged file, and of its old side, is one an address can name", () => {
	const blob = "d".repeat(40);
	const on = {
		files: [file],
		unchangedFiles: [{ fileId: "file_same", path: "same.ts", blob, ownerIds: [] }],
	};
	const anchors = (["old", "new"] as const).map((side) => ({
		...onLines(side, 5, 6, blob),
		fileId: "file_same",
	}));
	const [, second] = citedPlaces({ id: "bc", anchors }, new Map([["file_same", "same.ts"]]), on);
	expect(second).toMatchObject({
		label: "same.ts, lines 5 to 6",
		change: { fileId: "file_same", line: { side: "new", number: 5 } },
	});
	const [stale] = anchors.map((anchor) => linesOn({ ...anchor, blob: "e".repeat(40) }, on));
	expect(stale).toBeUndefined();
});

test("a comment is on a removed line, and a citation on an old one", () => {
	const anchor = onLines("old", 12, 12);
	expect(lineText(anchor)).toBe("removed line 12");
	expect(citedText({ side: "old", startLine: 12, endLine: 12 })).toBe("old line 12");
});

test("a cited place names its file, its side and its lines, and a second one goes by its line", () => {
	const anchors = [
		onLines("new", 4, 4),
		onLines("old", 2, 3),
		onLines("new", 6, 6, "c".repeat(40)),
		{ ...onLines("new", 9, 9), fileId: "file_b" },
	];
	const places = citedPlaces({ id: "ev", anchors }, new Map([[file.fileId, "a.ts"]]), {
		files: [file],
		unchangedFiles: [],
	});
	expect(places.map(({ label }) => label)).toEqual([
		"a.ts, line 4",
		"a.ts, old lines 2 to 3",
		"a.ts, line 6",
		"file_b, line 9",
	]);
	expect(places.map(({ change }) => change)).toEqual([
		{ comparisonId: "cmp_1", fileId: "file_a", anchorId: "ev" },
		{
			comparisonId: "cmp_1",
			fileId: "file_a",
			anchorId: undefined,
			line: { side: "old", number: 2 },
		},
		// Its number means another line here, so it leads to the file.
		{ comparisonId: "cmp_1", fileId: "file_a", anchorId: undefined, line: undefined },
		{ comparisonId: "cmp_1", fileId: "file_b", anchorId: "ev" },
	]);
});

test("a finding resolved again is listed once, with its last time", () => {
	const [first, again] = ["2026-01-05T09:00:00.000Z", "2026-01-05T10:00:00.000Z"].map((at) => ({
		evidenceId: "ev_1",
		at,
	})) as [{ evidenceId: string; at: string }, { evidenceId: string; at: string }];
	const once = withResolved({ comments: [], drafts: [] }, first, true);
	expect(withResolved(once, again, true).resolvedFindings).toEqual([again]);
});
