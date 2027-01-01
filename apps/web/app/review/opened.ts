import type { ComparisonHistory } from "@mergemap/api";

import type { Review } from "./provider";

/** What a review shows, by the IDs that an address names it with. */
export const openedIn = ({
	history,
	manifest,
}: Pick<Review, "history" | "manifest">): ComparisonHistory["opened"] =>
	history?.opened ?? { comparisonId: manifest.comparison.id };

/**
 * Whether nothing can be done on what is open: an earlier comparison, or the changes since one.
 * Work is only done on the latest comparison, and on any one of a provider that keeps no history.
 */
export const isReadOnly = (review: Pick<Review, "history" | "manifest">): boolean => {
	const { comparisonId, since } = openedIn(review);
	const latest = review.history?.comparisons.at(-1);
	return since !== undefined || (latest !== undefined && latest.comparisonId !== comparisonId);
};
