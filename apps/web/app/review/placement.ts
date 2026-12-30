import type { Anchor, FileChange, FilePatch } from "@mergemap/contracts";
import { locate } from "@mergemap/review";

import { lineName } from "./address";
import type { FileLine } from "./address";

/** Something on an anchor, and why it has no line in the diff when it has none. */
export interface TopNote<T> {
	item: T;
	message?: string;
}

/** Where the things anchored in a file show in its diff. */
export interface Placement<T> {
	/** Above the first line: what's about the whole file, and what has no line here. */
	top: Array<TopNote<T>>;
	/** Below a line, by the line's name. */
	below: Map<string, Array<T>>;
}

const elsewhere = {
	"other-revision": "This is on another revision of the file.",
	"not-in-change": "This line isn't part of this change.",
} as const;

/** The first and the last line an anchor has in a diff, or why it has none. */
export function linesAt(
	patch: FilePatch,
	file: FileChange,
	anchor: Anchor,
): { first: FileLine; last: FileLine } | { message?: string } {
	const location = locate(patch, file, anchor);
	if (location.at === "lines") {
		const { side, startLine, endLine } = location;
		return { first: { side, number: startLine }, last: { side, number: endLine } };
	}
	// A patch with no text has a reason of its own, and says nothing of where a line is.
	const hasLines = patch.content.kind === "hunks" && patch.content.hunks.length > 0;
	return location.at === "file" || (location.at === "not-in-change" && !hasLines)
		? {}
		: { message: elsewhere[location.at] };
}

/** Places each item by its anchor, and never on a line that only has the same number. */
export function placeNotes<T>(
	patch: FilePatch,
	file: FileChange,
	items: Array<{ item: T; anchor: Anchor }>,
): Placement<T> {
	const top: Array<TopNote<T>> = [];
	const below = new Map<string, Array<T>>();
	for (const { item, anchor } of items) {
		const place = linesAt(patch, file, anchor);
		if ("last" in place) {
			const name = lineName(place.last);
			below.set(name, [...(below.get(name) ?? []), item]);
		} else {
			top.push({ item, ...place });
		}
	}
	return { top, below };
}
