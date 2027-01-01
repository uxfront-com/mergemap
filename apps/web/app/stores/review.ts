import { defineStore } from "pinia";
import { inject, ref, shallowRef, watch } from "vue";
import type { InjectionKey } from "vue";

import { isReadOnly, openedIn } from "../review/opened";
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

const readOnlyText =
	"This comparison is read-only, so this wasn't saved. Open the latest one to go on.";

/** The opened review. It's in a shallow ref, since a snapshot is large and never changes. */
export const useReviewStore = defineStore("review", () => {
	const provider = useReviewProvider();
	const state = shallowRef<ReviewState>({ status: "loading" });
	let latest = 0;
	/** Why the last action on a read-only comparison wasn't saved. */
	const refusal = ref<string>();

	/** Opens a review, unless it's already open at that comparison. The latest call wins. */
	const open = async (reviewId: string, comparisonId?: string, since?: string): Promise<void> => {
		const { value } = state;
		if (value.status === "ready" && value.review.id === reviewId) {
			const opened = openedIn(value.review);
			if (opened.comparisonId === comparisonId && opened.since === since) {
				// It ends a call for another one that's still on its way.
				latest += 1;
				return;
			}
		}
		await read(reviewId, comparisonId, since);
	};
	/** Reads a review, whatever is open. Gives it unless another call came since, or it failed. */
	const read = async (
		reviewId: string,
		comparisonId?: string,
		since?: string,
	): Promise<Review | undefined> => {
		latest += 1;
		const call = latest;
		state.value = { status: "loading" };
		refusal.value = undefined;
		let next: ReviewState;
		try {
			next = { status: "ready", review: await provider.open(reviewId, comparisonId, since) };
		} catch (error) {
			next = stateOf(error);
		}
		if (call !== latest) {
			return undefined;
		}
		state.value = next;
		return next.status === "ready" ? next.review : undefined;
	};

	/**
	 * Reads the open review again, at its newest comparison. An address that names the one that's
	 * open would change nothing, so whoever calls this goes to the address of what it gives.
	 */
	const openNewest = async (): Promise<Review | undefined> => {
		const { value } = state;
		return value.status === "ready" ? read(value.review.id) : undefined;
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

	/** Whether work can be saved on a review, and says on the page why when it can't. */
	function mayWrite(on: Review): boolean {
		const isRefused = isReadOnly(on);
		refusal.value = isRefused ? readOnlyText : undefined;
		return !isRefused;
	}

	return { state, refusal, open, openNewest, mayWrite };
});
