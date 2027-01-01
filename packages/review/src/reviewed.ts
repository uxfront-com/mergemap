import type { ReviewAction, ReviewEvent } from "@mergemap/contracts";

const marks: ReadonlySet<ReviewAction["kind"]> = new Set(["mark-file", "mark-group"]);

/**
 * The ID of the comparison that a viewer reviewed last: the one they decided on last, or else the
 * one they last marked a file on. Nothing when they did neither.
 *
 * @param events Every reviewer's events on the review, by sequence.
 */
export function reviewedComparison(
	events: Array<ReviewEvent>,
	viewerId: string,
): string | undefined {
	const own = events.filter(({ actorId }) => actorId === viewerId);
	const decided = own.filter(({ action }) => action.kind === "decide");
	const marked = own.filter(({ action }) => marks.has(action.kind));
	return (decided.at(-1) ?? marked.at(-1))?.comparisonId;
}

/** Whether the same reviewer decided again since, on the same snapshot of the same review. */
export const isReplacedDecision = (
	{ action, actorId, reviewId, snapshotId, sequence }: ReviewEvent,
	events: Iterable<ReviewEvent>,
): boolean =>
	action.kind === "decide" &&
	[...events].some(
		(later) =>
			later.action.kind === "decide" &&
			later.actorId === actorId &&
			later.reviewId === reviewId &&
			later.snapshotId === snapshotId &&
			later.sequence > sequence,
	);
