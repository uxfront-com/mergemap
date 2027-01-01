import type {
	Anchor,
	ChangedLines,
	FileChange,
	FilePatch,
	LinesTarget,
	PatchHunk,
	PatchLine,
} from "@mergemap/contracts";
import { diffArrays } from "diff";

import { CONTEXT_LINES, splitLines } from "./digest";
import type { SourceProvider } from "./ports";

/** How many added and removed lines a diff looks for before it gives up on finding the fewest. */
const MAX_EDITS = 5000;
/** How many lines a diff reads, in both texts together. Millions of them would hold up a service. */
const MAX_LINES_READ = 500_000;

/** Whether the texts have more lines than a diff reads. It counts no further than that. */
function hasTooManyLines(...texts: Array<string>): boolean {
	let count = 0;
	for (const text of texts) {
		let start = 0;
		while (start < text.length) {
			count += 1;
			if (count > MAX_LINES_READ) {
				return true;
			}
			const end = text.indexOf("\n", start);
			start = end === -1 ? text.length : end + 1;
		}
	}
	return false;
}

/** Every line of both texts in order, each as unchanged, removed or added. */
function compareLines(oldLines: Array<string>, newLines: Array<string>): Array<PatchLine> {
	const parts = diffArrays(oldLines, newLines, { maxEditLength: MAX_EDITS }) ?? [
		// Past the limit, one removed and one added block still give both texts back exactly.
		{ removed: true, added: false, value: oldLines },
		{ removed: false, added: true, value: newLines },
	];
	return parts.flatMap(({ added, removed, value }) => {
		const kind = added ? "added" : removed ? "removed" : "context";
		return value.map((text): PatchLine => ({ kind, text }));
	});
}

/** The changed lines with `CONTEXT_LINES` around them. Changes whose context meets share a hunk. */
function hunksOf(lines: Array<PatchLine>): Array<PatchHunk> {
	const ranges: Array<{ start: number; end: number }> = [];
	lines.forEach(({ kind }, index) => {
		if (kind === "context") {
			return;
		}
		const start = Math.max(0, index - CONTEXT_LINES);
		const end = Math.min(lines.length, index + 1 + CONTEXT_LINES);
		const last = ranges.at(-1);
		if (last !== undefined && start <= last.end) {
			last.end = end;
		} else {
			ranges.push({ start, end });
		}
	});

	const hunks: Array<PatchHunk> = [];
	let index = 0;
	let oldStart = 1;
	let newStart = 1;
	const advanceTo = (end: number): void => {
		for (; index < end; index += 1) {
			oldStart += lines[index]?.kind === "added" ? 0 : 1;
			newStart += lines[index]?.kind === "removed" ? 0 : 1;
		}
	};
	for (const { start, end } of ranges) {
		advanceTo(start);
		hunks.push({ oldStart, newStart, lines: lines.slice(start, end) });
		advanceTo(end);
	}
	return hunks;
}

/**
 * Computes a file's patch from the exact text of its two blobs. A change whose text isn't all
 * there, by the manifest or because nobody can read a blob, gives the reason and never an empty
 * diff. So does one with more than `MAX_LINES_READ` lines, as `truncated`.
 */
export async function filePatch(
	file: FileChange,
	comparisonId: string,
	sources: SourceProvider,
): Promise<FilePatch> {
	const { fileId, patchDigest, patch, oldBlob, newBlob } = file;
	const about = { comparisonId, fileId, patchDigest };
	if (patch !== "complete") {
		return { ...about, content: { kind: "unavailable", reason: patch } };
	}
	const textOf = async (blob: string | null) => (blob === null ? "" : sources.text(blob));
	const [oldText, newText] = await Promise.all([textOf(oldBlob), textOf(newBlob)]);
	if (oldText === undefined || newText === undefined) {
		return { ...about, content: { kind: "unavailable", reason: "inaccessible" } };
	}
	if (hasTooManyLines(oldText, newText)) {
		return { ...about, content: { kind: "unavailable", reason: "truncated" } };
	}
	const hunks = hunksOf(compareLines(splitLines(oldText), splitLines(newText)));
	return { ...about, content: { kind: "hunks", hunks } };
}

/** How many lines a patch adds and removes, or nothing when its text isn't there to count. */
export function changedLinesOf({ content }: FilePatch): ChangedLines | undefined {
	if (content.kind === "unavailable") {
		return undefined;
	}
	const totals = { added: 0, removed: 0 };
	for (const { kind } of content.hunks.flatMap((hunk) => hunk.lines)) {
		if (kind !== "context") {
			totals[kind] += 1;
		}
	}
	return totals;
}

/** Where an anchor is in a file's patch, or why the patch has no line for it. */
export type Location =
	| { at: "file" }
	| { at: "lines"; side: LinesTarget["side"]; startLine: number; endLine: number }
	| { at: "not-in-change" }
	| { at: "other-revision" };

/** The numbers of a hunk's lines on one side: its first, and the one after its last. */
function rangeOn(side: LinesTarget["side"], { oldStart, newStart, lines }: PatchHunk) {
	const [start, other] = side === "old" ? [oldStart, "added"] : [newStart, "removed"];
	return { start, end: start + lines.filter(({ kind }) => kind !== other).length };
}

/** Whether an anchor of the file is on neither revision of this change that it could be on. */
export function isOnOtherRevision(
	{ oldBlob, newBlob }: FileChange,
	{ blob, target }: Anchor,
): boolean {
	if (target.kind === "file") {
		return blob !== oldBlob && blob !== newBlob;
	}
	return blob !== (target.side === "old" ? oldBlob : newBlob);
}

/**
 * Finds an anchor of the file in its patch. The blob is compared first, so an anchor on another
 * revision never lands on a line that only has the same number.
 *
 * @returns For a range the hunks show only a part of, its first and its last line that show.
 */
export function locate(patch: FilePatch, file: FileChange, anchor: Anchor): Location {
	if (isOnOtherRevision(file, anchor)) {
		return { at: "other-revision" };
	}
	const { target } = anchor;
	if (target.kind === "file") {
		return { at: "file" };
	}
	const { side } = target;
	const hunks = patch.content.kind === "hunks" ? patch.content.hunks : [];
	const shown = hunks
		.map((hunk) => rangeOn(side, hunk))
		.map(({ start, end }) => ({
			startLine: Math.max(start, target.startLine),
			endLine: Math.min(end - 1, target.endLine),
		}))
		.filter(({ startLine, endLine }) => startLine <= endLine);
	const [first] = shown;
	const last = shown.at(-1);
	return first === undefined || last === undefined
		? { at: "not-in-change" }
		: { at: "lines", side, startLine: first.startLine, endLine: last.endLine };
}
