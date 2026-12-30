import type {
	BehaviorChange,
	Evidence,
	Pattern,
	ReviewPath,
	SnapshotManifest,
} from "@mergemap/contracts";

/** One review at one comparison, as a screen reads it. */
export interface Review {
	id: string;
	manifest: SnapshotManifest;
	evidence: Array<Evidence>;
	behaviorChanges: Array<BehaviorChange>;
	patterns: Array<Pattern>;
	paths: Array<ReviewPath>;
}

/** Where the app reads its reviews from. */
export interface ReviewProvider {
	/**
	 * Opens a review at a comparison, or at the review's current one with no comparison ID.
	 *
	 * @throws NotFoundError naming the review or the comparison. Any other error is a failure.
	 */
	open(reviewId: string, comparisonId?: string): Promise<Review>;
}

/** A review or a comparison the provider doesn't have. */
export class NotFoundError extends Error {
	override readonly name = "NotFoundError";
}
