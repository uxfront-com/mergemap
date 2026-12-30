import type { FileChange, Pattern, ReviewMark } from "@mergemap/contracts";
import { isActive, isComplete } from "@mergemap/review";

/** What marking a pattern's files at once would do, as the reviewer is shown it. */
export interface GroupPreview {
	/** The pattern as it was shown. Its `manifestDigest` is what a confirmation is checked against. */
	pattern: Pattern;
	/** The files that already have a mark, which stays as it is. */
	reviewed: Array<string>;
	/** The files that get a mark. */
	unreviewed: Array<string>;
}

/** The files whose change isn't all here. A group with one can't be marked at once. */
export function incompleteFiles({ matches }: Pattern, files: Array<FileChange>): Array<string> {
	const byId = new Map(files.map((file) => [file.fileId, file]));
	return matches.flatMap(({ fileId }) => {
		const file = byId.get(fileId);
		return file !== undefined && isComplete(file) ? [] : [fileId];
	});
}

/** Previews a group over all its matches, whatever a filter shows. */
export function previewGroup(pattern: Pattern, marked: ReadonlySet<string>): GroupPreview {
	const fileIds = [...new Set(pattern.matches.map(({ fileId }) => fileId))];
	return {
		pattern,
		reviewed: fileIds.filter((fileId) => marked.has(fileId)),
		unreviewed: fileIds.filter((fileId) => !marked.has(fileId)),
	};
}

/** Each batch that marked this group and still has an active mark, with how many. */
export function activeBatches(
	{ manifestDigest }: Pattern,
	marks: Array<ReviewMark>,
): Array<{ batchId: string; count: number }> {
	const counts = new Map<string, number>();
	for (const mark of marks) {
		// A batch's mark holds the digest of the pattern it was made from.
		if (mark.batchId !== undefined && isActive(mark) && mark.contextDigest === manifestDigest) {
			counts.set(mark.batchId, (counts.get(mark.batchId) ?? 0) + 1);
		}
	}
	return [...counts].map(([batchId, count]) => ({ batchId, count }));
}
