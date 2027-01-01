import type { ReviewAction, ReviewEvent } from "@mergemap/contracts";

const marks: ReadonlySet<ReviewAction["kind"]> = new Set(["mark-file", "mark-group"]);

/**
 * The ID of the comparison that a viewer reviewed last: the one they decided on last, or else the
 * one they last marked a file on. Nothing when they did neither.
 *
 * @param events Every reviewer's events on the review, in the order that counts.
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

/**
 * Whether the same reviewer decided again since, on the same snapshot of the same review.
 *
 * @param events The events in the order that counts, which needn't be that of their sequences.
 */
export function isReplacedDecision(event: ReviewEvent, events: Iterable<ReviewEvent>): boolean {
	const { action, actorId, operationId, reviewId, snapshotId } = event;
	if (action.kind !== "decide") {
		return false;
	}
	const all = [...events];
	const place = all.findIndex((it) => it.operationId === operationId && it.actorId === actorId);
	return all
		.slice(place + 1)
		.some(
			(later) =>
				later.action.kind === "decide" &&
				later.actorId === actorId &&
				later.reviewId === reviewId &&
				later.snapshotId === snapshotId,
		);
}
