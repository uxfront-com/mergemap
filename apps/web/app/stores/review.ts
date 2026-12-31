import { defineStore } from "pinia";
import { inject, shallowRef, watch } from "vue";
import type { InjectionKey } from "vue";

import { NotFoundError, OtherRevisionError, SignInNeededError } from "../review/provider";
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
	| { status: "not-found" | "other-revision" | "signed-out" | "failed"; message: string };

/** What the page shows for a review that couldn't be opened. */
function stateOf(error: unknown): ReviewState {
	const status =
		error instanceof OtherRevisionError
			? "other-revision"
			: error instanceof NotFoundError
				? "not-found"
				: error instanceof SignInNeededError
					? "signed-out"
					: "failed";
	return { status, message: error instanceof Error ? error.message : String(error) };
}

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
			next = stateOf(error);
		}
		if (call === latest) {
			state.value = next;
		}
	};

	watch(
		() => provider.lost?.value,
		(lost) => {
			const { value } = state;
			if (lost !== undefined && value.status === "ready" && value.review.id === lost.reviewId) {
				state.value = { status: "not-found", message: lost.message };
			}
		},
		{ flush: "sync" },
	);

	return { state, open };
});
