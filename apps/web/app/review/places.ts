import type { Anchor } from "@mergemap/contracts";

import type { Selection } from "./address";

/** A place a record cites, and what selecting it changes. */
export interface CitedPlace {
	/** The file's name and its line, like `database.ts, line 58`. */
	label: string;
	change: Partial<Selection>;
}

/** An anchor's line in words, or nothing for a whole file. */
export function lineText({ target }: Anchor): string | undefined {
	if (target.kind === "file") {
		return undefined;
	}
	const { side, startLine, endLine } = target;
	const lines = startLine === endLine ? `line ${startLine}` : `lines ${startLine} to ${endLine}`;
	return side === "old" ? `removed ${lines}` : lines;
}

/**
 * The places a record cites. Each names its file, since a selection with no file keeps the open
 * one, and a citation may be in another.
 *
 * @param names What each file goes by.
 */
export function citedPlaces(
	{ id, anchors }: { id: string; anchors: Array<Anchor> },
	names: Map<string, string>,
): Array<CitedPlace & { anchor: Anchor }> {
	return anchors.map((anchor) => ({
		anchor,
		label: [names.get(anchor.fileId) ?? anchor.fileId, lineText(anchor)].filter(Boolean).join(", "),
		change: { fileId: anchor.fileId, anchorId: id },
	}));
}
