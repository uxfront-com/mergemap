import { defineStore } from "pinia";
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";

import { readAddress, writeAddress } from "../review/address";
import type { Selection } from "../review/address";
import { resolveSelection } from "../review/selection";
import { useReviewStore } from "./review";

/** What the address selects. The address owns the selection, so changing it is a navigation. */
export const useSelectionStore = defineStore("selection", () => {
	const route = useRoute();
	const router = useRouter();
	const reviews = useReviewStore();

	const read = computed(() => {
		const { review = "", tab = "" } = route.params;
		return readAddress(String(review), String(tab), route.query);
	});
	const resolved = computed(() => {
		const { address } = read.value;
		if (reviews.state.status !== "ready") {
			return undefined;
		}
		// Right after a navigation the store can still hold the review before it.
		const { review } = reviews.state;
		const { comparisonId = review.manifest.comparison.id } = address.selection;
		return review.id === address.reviewId && review.manifest.comparison.id === comparisonId
			? resolveSelection(review, address)
			: undefined;
	});

	/** Where the app is. Once the review opens, it holds only IDs the review has. */
	const address = computed(() => resolved.value?.address ?? read.value.address);
	const selected = computed(() => resolved.value?.selected);
	const problems = computed(() => [...read.value.problems, ...(resolved.value?.problems ?? [])]);

	/**
	 * Selects something else, as a new entry in the browser's history. Another file drops the
	 * selected line and anchor, which are places in the file before it. A line drops the anchor, and
	 * an anchor the line.
	 */
	async function select(change: Partial<Selection>): Promise<void> {
		const { selection } = address.value;
		const moved = change.fileId !== undefined && change.fileId !== selection.fileId;
		await router.push(
			writeAddress({
				...address.value,
				selection: {
					...selection,
					...((moved || change.line !== undefined) && { anchorId: undefined }),
					...((moved || change.anchorId !== undefined) && { line: undefined }),
					...change,
				},
			}),
		);
	}

	return { address, selected, problems, select };
});
