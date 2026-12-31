import type { Anchor } from "@mergemap/contracts";

import { lineName } from "./address";
import type { Notes, Place, Spot } from "./provider";

/** Whether two anchors are the same place to write at: one side's line, or the whole file. */
export function isSamePlace(a: Anchor, b: Anchor): boolean {
	if (a.fileId !== b.fileId || a.target.kind === "file" || b.target.kind === "file") {
		return a.fileId === b.fileId && a.target.kind === b.target.kind;
	}
	return a.target.side === b.target.side && a.target.startLine === b.target.startLine;
}

/** Where a place is, known before its anchor is. */
export function spotOf(place: Place): Spot {
	if ("anchor" in place) {
		return { fileId: place.fileId, line: place.line };
	}
	const { fileId, target } = place;
	return target.kind === "file"
		? { fileId }
		: { fileId, line: { side: target.side, number: target.startLine } };
}

/** What a spot goes by in a map. */
export const spotKey = ({ fileId, line }: Spot): string =>
	JSON.stringify([fileId, line && lineName(line)]);

/** A place's anchor, once it's known. */
export const anchorIn = async (place: Place): Promise<Anchor> =>
	"anchor" in place ? place.anchor : place;

/** The notes with another draft at a place, or with none there when its text is empty. */
export const withDraft = (notes: Notes, anchor: Anchor, body: string): Notes => ({
	...notes,
	drafts: [
		...notes.drafts.filter((draft) => !isSamePlace(draft.anchor, anchor)),
		...(body.trim() === "" ? [] : [{ anchor, body }]),
	],
});

/** The notes with one more comment, which takes the place of its draft. */
export const withComment = (notes: Notes, comment: Notes["comments"][number]): Notes => ({
	...withDraft(notes, comment.anchor, ""),
	comments: [...notes.comments, comment],
});

/** The notes with a finding resolved, or open again. */
export function withResolved(
	notes: Notes,
	finding: NonNullable<Notes["resolvedFindings"]>[number],
	isResolved: boolean,
): Notes {
	const others = (notes.resolvedFindings ?? []).filter(
		({ evidenceId }) => evidenceId !== finding.evidenceId,
	);
	return { ...notes, resolvedFindings: isResolved ? [...others, finding] : others };
}

/** The notes without a comment. */
export const withoutComment = (notes: Notes, id: string): Notes => ({
	...notes,
	comments: notes.comments.filter((comment) => comment.id !== id),
});
