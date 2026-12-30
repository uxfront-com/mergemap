import { defineStore } from "pinia";
import { inject, shallowRef } from "vue";
import type { InjectionKey } from "vue";

import { NotFoundError } from "../review/provider";
import type { Review, ReviewProvider } from "../review/provider";

/** What the host provides, and the only way a screen or a store reads a review. */
export const reviewProviderKey: InjectionKey<ReviewProvider> = Symbol("review provider");

/** The app's provider, for a store. */
export function useReviewProvider(): ReviewProvider {
	const provider = inject(reviewProviderKey);
	if (provider === undefined) {
		throw new Error("The app has no review provider. A plugin has to provide one.");
	}
	return provider;
}

export type ReviewState =
	| { status: "loading" }
	| { status: "ready"; review: Review }
	| { status: "not-found" | "failed"; message: string };

/** The opened review. It's in a shallow ref, since a snapshot is large and never changes. */
export const useReviewStore = defineStore("review", () => {
	const provider = useReviewProvider();
	const state = shallowRef<ReviewState>({ status: "loading" });
	let latest = 0;

	/** Opens a review, unless it's already open at that comparison. The latest call wins. */
	const open = async (reviewId: string, comparisonId?: string): Promise<void> => {
		latest += 1;
		const call = latest;
		const { value } = state;
		if (
			value.status === "ready" &&
			value.review.id === reviewId &&
			value.review.manifest.comparison.id === comparisonId
		) {
			return;
		}
		state.value = { status: "loading" };
		let next: ReviewState;
		try {
			next = { status: "ready", review: await provider.open(reviewId, comparisonId) };
		} catch (error) {
			next = {
				status: error instanceof NotFoundError ? "not-found" : "failed",
				message: error instanceof Error ? error.message : String(error),
			};
		}
		if (call === latest) {
			state.value = next;
		}
	};

	return { state, open };
});
