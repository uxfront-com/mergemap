import type { Anchor, FileChange } from "@mergemap/contracts";

import type { Selection } from "./address";

/** A place a record cites, and what selecting it changes. */
export interface CitedPlace {
	/** The file's name and its line, like `database.ts, line 58`. */
	label: string;
	change: Partial<Selection>;
	anchor: Anchor;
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

/** Whether an anchor's lines are those of the change, and not of another revision of the file. */
const isOnChange = ({ fileId, blob, target }: Anchor, files: Array<FileChange>): boolean =>
	target.kind === "lines" &&
	files.some(
		(file) =>
			file.fileId === fileId && file[target.side === "old" ? "oldBlob" : "newBlob"] === blob,
	);

/**
 * What selects an anchor. A record's ID alone means its first place in the file, so another one
 * goes by its line. One with no line in the change goes by its file.
 */
function changeTo(
	id: string,
	anchor: Anchor,
	isFirst: boolean,
	files: Array<FileChange>,
): Partial<Selection> {
	const { comparisonId, fileId, target } = anchor;
	if (isFirst) {
		return { comparisonId, fileId, anchorId: id };
	}
	return {
		comparisonId,
		fileId,
		anchorId: undefined,
		line:
			target.kind === "lines" && isOnChange(anchor, files)
				? { side: target.side, number: target.startLine }
				: undefined,
	};
}

/**
 * The places a record cites. Each names its file and its comparison, since a selection keeps the
 * open ones, and a citation may be in others.
 *
 * @param names What each file goes by.
 * @param files The changed files of the record's comparison, which say what revision a line is on.
 */
export function citedPlaces(
	{ id, anchors }: { id: string; anchors: Array<Anchor> },
	names: Map<string, string>,
	files: Array<FileChange>,
): Array<CitedPlace> {
	return anchors.map((anchor) => ({
		anchor,
		label: [names.get(anchor.fileId) ?? anchor.fileId, lineText(anchor)].filter(Boolean).join(", "),
		change: changeTo(
			id,
			anchor,
			anchor === anchors.find(({ fileId }) => fileId === anchor.fileId),
			files,
		),
	}));
}
