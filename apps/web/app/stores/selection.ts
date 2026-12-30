import { defineStore } from "pinia";
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";

import { readAddress, writeAddress } from "../review/address";
import type { Address, Selection, Tab, WrittenAddress } from "../review/address";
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

	/** What a comparison doesn't share with another: its paths, its patterns and a line's number. */
	function atComparison(comparisonId: string): Partial<Selection> {
		const { state } = reviews;
		const isWhole = state.status === "ready" && state.review.full.comparison.id === comparisonId;
		return {
			line: undefined,
			pathId: undefined,
			patternId: undefined,
			// One commit has no plan to follow.
			view: isWhole ? "plan" : "tree",
		};
	}

	/**
	 * Where another selection is. Another file drops the
	 * selected line and anchor, which are places in the file before it. A line drops the anchor, and
	 * an anchor the line. A file takes the place of an area, and an area leaves the file as it is.
	 */
	function changed(change: Partial<Selection>, tab: Tab | undefined): Address {
		const { selection } = address.value;
		const { comparisonId = selection.comparisonId, fileId } = change;
		const moved = fileId !== undefined && fileId !== selection.fileId;
		return {
			...address.value,
			tab,
			selection: {
				...selection,
				...(comparisonId !== undefined &&
					comparisonId !== selection.comparisonId &&
					atComparison(comparisonId)),
				...((moved || change.line !== undefined) && { anchorId: undefined }),
				...(change.fileId !== undefined && { areaId: undefined }),
				...((moved || change.anchorId !== undefined) && { line: undefined }),
				...change,
			},
		};
	}
	/** The address of another selection, for a link to it on a tab. */
	const linkTo = (tab: Tab, change: Partial<Selection> = {}): WrittenAddress =>
		writeAddress(changed(change, tab));
	/** Selects something else on this tab, as a new entry in the browser's history. */
	async function select(change: Partial<Selection>): Promise<void> {
		await router.push(writeAddress(changed(change, address.value.tab)));
	}

	return { address, selected, problems, linkTo, select };
});
