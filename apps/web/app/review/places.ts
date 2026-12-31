import type { Anchor, SnapshotManifest } from "@mergemap/contracts";
import { blobsOf } from "@mergemap/review";
import type { LineRange } from "@mergemap/review";

import type { Selection } from "./address";

/** A place a record cites, and what selecting it changes. */
export interface CitedPlace {
	/** The file's name and its line, like `database.ts, line 58`. */
	label: string;
	change: Partial<Selection>;
	anchor: Anchor;
}

/** A range in words, with a word for the lines of the old side. */
function rangeText({ side, startLine, endLine }: LineRange, old: string): string {
	const lines = startLine === endLine ? `line ${startLine}` : `lines ${startLine} to ${endLine}`;
	return side === "old" ? `${old} ${lines}` : lines;
}

/** The line in words that a comment's anchor is on, or nothing for a whole file. */
export const lineText = ({ target }: Anchor): string | undefined =>
	target.kind === "file" ? undefined : rangeText(target, "removed");

/** Cited lines in words. One of the old side may still be there, so it isn't called removed. */
export const citedText = (range: LineRange): string => rangeText(range, "old");

/** The files of a comparison, which say what revision a line is on. */
type Files = Pick<SnapshotManifest, "files" | "unchangedFiles">;

/** An anchor's lines, when they're of a revision that the comparison has. */
export function linesOn({ fileId, blob, target }: Anchor, on: Files): LineRange | undefined {
	return target.kind === "lines" && blobsOf(on, fileId)?.[target.side] === blob
		? target
		: undefined;
}

/**
 * What selects an anchor. A record's ID alone means its first place in the file, so another one
 * goes by its line. One on another revision goes by its file.
 */
function changeTo(id: string, anchor: Anchor, isFirst: boolean, on: Files): Partial<Selection> {
	const { comparisonId, fileId } = anchor;
	if (isFirst) {
		return { comparisonId, fileId, anchorId: id };
	}
	const lines = linesOn(anchor, on);
	return {
		comparisonId,
		fileId,
		anchorId: undefined,
		line: lines && { side: lines.side, number: lines.startLine },
	};
}

/**
 * The places a record cites. Each names its file and its comparison, since a selection keeps the
 * open ones, and a citation may be in others.
 *
 * @param names What each file goes by.
 * @param on The manifest of the record's comparison.
 */
export function citedPlaces(
	{ id, anchors }: { id: string; anchors: Array<Anchor> },
	names: Map<string, string>,
	on: Files,
): Array<CitedPlace> {
	return anchors.map((anchor) => ({
		anchor,
		label: [
			names.get(anchor.fileId) ?? anchor.fileId,
			...(anchor.target.kind === "lines" ? [citedText(anchor.target)] : []),
		].join(", "),
		change: changeTo(
			id,
			anchor,
			anchor === anchors.find(({ fileId }) => fileId === anchor.fileId),
			on,
		),
	}));
}
