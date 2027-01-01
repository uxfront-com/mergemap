import type { FileChange, Pattern, ReviewMark } from "@mergemap/contracts";
import { isActive, isComplete } from "@mergemap/review";

import type { Review } from "./provider";
import { pathOf } from "./selection";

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

/** How many files a group has, and in how many places its edit is in them. */
export function totalsOf({ matches }: Pattern): { files: number; occurrences: number } {
	return {
		files: new Set(matches.map(({ fileId }) => fileId)).size,
		occurrences: matches.reduce((sum, { occurrences }) => sum + occurrences, 0),
	};
}

/** The file whose change stands for its group: the first match by path whose whole diff is here. */
export function representativeOf(
	{ matches }: Pattern,
	files: Array<FileChange>,
): FileChange | undefined {
	const matched = new Set(matches.map(({ fileId }) => fileId));
	const shown = files.filter((file) => matched.has(file.fileId) && isComplete(file));
	return shown.sort((a, b) => (pathOf(a) < pathOf(b) ? -1 : 1))[0];
}

/** What a group's files are found in. A file goes by another ID in each comparison. */
type InReview = Pick<Review, "manifest" | "patterns" | "withheld">;

/**
 * The group of a review that an older one became: the one of the same rule that shares the most
 * paths with it. Nothing when none shares any, or when a path of the older one was withheld.
 */
export function groupNow(
	old: Pattern,
	before: InReview,
	{ manifest, patterns }: InReview,
): Pattern | undefined {
	if (old.matches.some(({ fileId }) => before.withheld?.has(fileId))) {
		return undefined;
	}
	const pathsOf = ({ matches }: Pattern, files: Array<FileChange>): Array<string> => {
		const matched = new Set(matches.map(({ fileId }) => fileId));
		return files.filter(({ fileId }) => matched.has(fileId)).map(pathOf);
	};
	const paths = new Set(pathsOf(old, before.manifest.files));
	const [closest] = patterns
		.filter(({ ruleId }) => ruleId === old.ruleId)
		.map((pattern) => ({
			pattern,
			shared: pathsOf(pattern, manifest.files).filter((path) => paths.has(path)).length,
		}))
		.filter(({ shared }) => shared > 0)
		.sort((a, b) => b.shared - a.shared);
	return closest?.pattern;
}

/** Each batch that marked this group, with how many of its marks are active. */
export function batchesOf(
	{ manifestDigest }: Pattern,
	marks: Array<ReviewMark>,
): Array<{ batchId: string; count: number }> {
	const counts = new Map<string, number>();
	for (const mark of marks) {
		// A batch's mark holds the digest of the pattern it was made from.
		if (mark.batchId !== undefined && mark.contextDigest === manifestDigest) {
			counts.set(mark.batchId, (counts.get(mark.batchId) ?? 0) + Number(isActive(mark)));
		}
	}
	return [...counts].map(([batchId, count]) => ({ batchId, count }));
}
