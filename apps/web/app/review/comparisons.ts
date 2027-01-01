import type { KnownComparison } from "@mergemap/api";
import type { Pattern, PatternSearch } from "@mergemap/contracts";

import type { Selection } from "./address";
import { incompleteFiles } from "./groups";
import { isReadOnly, openedIn } from "./opened";
import type { Review } from "./provider";
import { counted, shortRevision } from "./words";

/** What the page says of a review's comparisons, and which ones it leads to. */
export interface ComparisonWords {
	title: string;
	/** The ones that can be opened from here. */
	links: Array<{ label: string; to: "latest" | "previous" | "since"; change: Partial<Selection> }>;
	/**
	 * What the reader has to know of the open one, and why another one has no link. That the pull
	 * request is on another commit comes first, where the strip makes it stand out.
	 */
	notes: Array<string>;
}

const readOnlyNote = "This comparison is read-only. Work goes on the latest one.";
const firstNote = "This is the review's first comparison.";
const neverReviewedNote =
	"You haven't reviewed an earlier comparison, so there's nothing to compare with.";
const reviewedLatestNote = "Your review is on the latest commit.";
const lostReviewNote = "The comparison you reviewed can't be read any more.";
const movedBaseNote =
	"The target changed between these commits, so some edits may come from the target branch.";
const sameFilesNote = "Both commits hold the same files.";
const missingOwnersNote = "Some owners aren't known here. Their files are under No owner.";

const lostNote = ({ head }: KnownComparison): string =>
	head === undefined
		? "An earlier comparison can't be read any more."
		: `The earlier comparison ${shortRevision(head)} can't be read any more.`;

/** That the pull request moved on, or back, since the latest comparison was made. */
function newerHeadNote(newerHead: string, latest: KnownComparison): string {
	const now = shortRevision(newerHead);
	const ours = latest.head === undefined ? "" : ` This review is of ${shortRevision(latest.head)}.`;
	return `The pull request is now on ${now}.${ours} Run mergemap on ${now} to review it.`;
}

/** What is peculiar to the changes since a comparison. */
function sinceNotes(
	{ manifest }: Review,
	before: KnownComparison | undefined,
	after: KnownComparison | undefined,
): Array<string> {
	const isBaseKnown = before?.base !== undefined && after?.base !== undefined;
	return [
		...(isBaseKnown && before.base !== after.base ? [movedBaseNote] : []),
		...(manifest.files.length === 0 ? [sameFilesNote] : []),
		...(manifest.files.some(({ ownerIds }) => ownerIds.length === 0) ? [missingOwnersNote] : []),
	];
}

/** Names the open comparison, and the way to the others. Nothing for a provider with no history. */
export function comparisonWords(review: Review): ComparisonWords | undefined {
	const { history, newerHead } = review;
	const latest = history?.comparisons.at(-1);
	if (history === undefined || latest?.comparisonId === undefined) {
		return undefined;
	}
	const { comparisons, reviewedId } = history;
	const opened = openedIn(review);
	const find = (id: string | undefined) =>
		id === undefined ? undefined : comparisons.find(({ comparisonId }) => comparisonId === id);
	const open = find(opened.comparisonId);
	const previous = open && comparisons[comparisons.indexOf(open) - 1];
	const reviewed = find(reviewedId);
	const isSince = opened.since !== undefined;
	const isLatest = !isReadOnly(review);

	const links: ComparisonWords["links"] = [];
	const notes: Array<string> = [];
	if (newerHead !== undefined) {
		notes.push(newerHeadNote(newerHead, latest));
	}
	if (!isLatest) {
		links.push({
			label: "Latest comparison",
			to: "latest",
			change: { comparisonId: latest.comparisonId },
		});
		notes.push(readOnlyNote);
	}
	if (isSince) {
		notes.push(...sinceNotes(review, find(opened.since), open));
	}

	if (previous?.kind === "readable") {
		links.push({
			label: "Previous comparison",
			to: "previous",
			change: { comparisonId: previous.comparisonId },
		});
	} else {
		notes.push(previous === undefined ? firstNote : lostNote(previous));
	}

	// The two heads are all it needs, so an unreadable comparison still serves when its own is known.
	const isOnLatestHead =
		reviewed !== undefined && (reviewed === latest || reviewed.head === latest.head);
	if (reviewed?.head !== undefined && !isOnLatestHead) {
		if (opened.since !== reviewedId) {
			links.push({
				label: "Changes since your review",
				to: "since",
				change: { comparisonId: latest.comparisonId, since: reviewedId },
			});
		}
	} else if (isLatest && previous !== undefined) {
		if (isOnLatestHead) {
			if (newerHead === undefined) {
				notes.push(reviewedLatestNote);
			}
		} else if (reviewed === undefined) {
			notes.push(neverReviewedNote);
		} else if (reviewed !== previous) {
			notes.push(lostReviewNote);
		}
	}

	const sinceTitle =
		opened.since === reviewedId
			? "Changes since your review"
			: "Changes since an earlier comparison";
	return {
		title: isSince ? sinceTitle : isLatest ? "Latest comparison" : "Earlier comparison",
		links,
		notes,
	};
}

/** Where a file of a read-only comparison is in the latest one, or why it can't be followed there. */
export function inLatest(
	{ history, withheld }: Review,
	fileId: string,
): { change: Partial<Selection> } | { note: string } {
	const same = history?.inLatest?.[fileId];
	if (same !== undefined) {
		return { change: { comparisonId: history?.comparisons.at(-1)?.comparisonId, fileId: same } };
	}
	return {
		note: withheld?.has(fileId)
			? "This file can't be followed to the latest comparison, because its name is restricted."
			: "The latest comparison lists no file under this path.",
	};
}

/** Whether the files of a group can be marked at once, and what the reviewer has to know of it. */
export type GroupMarking =
	| { isPossible: true; /** What may be missing from the group. */ note?: string }
	| { isPossible: false; reason: string };

const no = (reason: string): GroupMarking => ({ isPossible: false, reason });
const uncheckedNote =
	"This review's files weren't compared with GitHub's list, so the group may lack some.";

/**
 * Whether the files of a group can be marked at once: on the latest comparison, with every file and
 * all of its change, and where marks of a group are taken.
 */
export function canMarkGroups(
	review: Pick<Review, "history" | "manifest" | "providerCheck">,
	pattern: Pattern,
	{ marksGroups }: { marksGroups: boolean },
): GroupMarking {
	if (isReadOnly(review)) {
		return no("This group can't be marked here, since this comparison is read-only.");
	}
	if (review.providerCheck?.kind === "incomplete") {
		return no(
			"This group can't be marked at once, since this review lacks files that GitHub lists.",
		);
	}
	const incomplete = incompleteFiles(pattern, review.manifest.files).length;
	if (incomplete > 0) {
		const files = counted(incomplete, "file");
		return no(`This group can't be marked at once, since the change of ${files} isn't complete.`);
	}
	if (!marksGroups) {
		return no("This group can't be marked at once yet. Mark each file in its diff.");
	}
	return {
		isPossible: true,
		...(review.providerCheck?.kind === "unchecked" && { note: uncheckedNote }),
	};
}

/** Whether only the changes since a comparison are open, which nothing ever analyzed or checked. */
export const isSinceOpen = (review: Pick<Review, "history" | "manifest">): boolean =>
	openedIn(review).since !== undefined;

/** What a review with no group says, by how the search for repeated edits ended. */
const searchWords: Record<PatternSearch, string> = {
	complete: "No change repeats across files in this review.",
	"too-large": "This change is too large to look for repeated edits.",
	"out-of-time": "Looking for repeated edits took too long, so none are listed.",
	failed: "Repeated edits couldn't be looked for.",
};
/** Of an older review, or one by a later version whose outcome isn't known here. */
const unknownSearch = "This review doesn't say whether repeated edits were looked for.";
const searchText = ({ patternSearch }: Review["manifest"]): string =>
	(patternSearch && searchWords[patternSearch]) ?? unknownSearch;

/** What to say where a place has no finding or no description change, or a review no group. */
export const noneWords = (review: Pick<Review, "history" | "manifest">) => ({
	...(isSinceOpen(review)
		? {
				findings: "Findings belong to the latest comparison.",
				behavior: "Descriptions are compared in the latest comparison, and not here.",
			}
		: { findings: "No findings", behavior: "No description change" }),
	// A host may not keep the groups of an earlier comparison, and then it gives none.
	patterns: isReadOnly(review)
		? "Repeated changes aren't known in this comparison. Look for them in the latest one."
		: searchText(review.manifest),
});
