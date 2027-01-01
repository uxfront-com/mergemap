import { defineStore } from "pinia";
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";

import { readAddress, writeAddress } from "../review/address";
import type { Address, Selection, Tab, WrittenAddress } from "../review/address";
import { openedIn } from "../review/opened";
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
		const opened = openedIn(review);
		const { comparisonId = opened.comparisonId, since } = address.selection;
		return review.id === address.reviewId &&
			opened.comparisonId === comparisonId &&
			opened.since === since
			? resolveSelection(review, address)
			: undefined;
	});

	/** Where the app is. Once the review opens, it holds only IDs the review has. */
	const address = computed(() => resolved.value?.address ?? read.value.address);
	const selected = computed(() => resolved.value?.selected);
	const problems = computed(() => [...read.value.problems, ...(resolved.value?.problems ?? [])]);

	/**
	 * What goes with the comparison that is left, and the view the next one opens in. It decides by
	 * the one it goes to.
	 */
	function atComparison({ comparisonId, since }: Partial<Selection>): Partial<Selection> {
		const left = { line: undefined, pathId: undefined, patternId: undefined };
		const { state } = reviews;
		const review = state.status === "ready" ? state.review : undefined;
		const open = review && openedIn(review);
		const had = review?.history?.comparisons ?? [];
		const isHad = (id: string | undefined) => had.some((known) => known.comparisonId === id);
		const isSince = since !== undefined || open?.since !== undefined;
		if (isSince || (isHad(comparisonId) && isHad(open?.comparisonId))) {
			return {
				...left,
				// A file goes by another ID in each comparison of a review.
				areaId: undefined,
				fileId: undefined,
				anchorId: undefined,
				// The changes since a comparison were never analyzed, so they have no plan to follow.
				view: since === undefined ? "plan" : "tree",
			};
		}
		const isWhole = review?.full.comparison.id === comparisonId;
		// One commit has no plan to follow.
		return { ...left, view: isWhole ? "plan" : "tree" };
	}

	/**
	 * Where another selection is. Another file drops the
	 * selected line and anchor, which are places in the file before it. A line drops the anchor, and
	 * an anchor the line. A file takes the place of an area, and an area leaves the file as it is. A
	 * comparison is the whole of one, unless the change also names the one it's since.
	 */
	function changed(change: Partial<Selection>, tab: Tab | undefined): Address {
		const { selection } = address.value;
		const { comparisonId = selection.comparisonId, fileId } = change;
		const isNamed = change.comparisonId !== undefined || "since" in change;
		const since = isNamed ? change.since : selection.since;
		const isMove = comparisonId !== selection.comparisonId || since !== selection.since;
		const moved = fileId !== undefined && fileId !== selection.fileId;
		return {
			...address.value,
			tab,
			selection: {
				...selection,
				...(isMove && atComparison({ comparisonId, since })),
				...((moved || change.line !== undefined) && { anchorId: undefined }),
				...(change.fileId !== undefined && { areaId: undefined }),
				...((moved || change.anchorId !== undefined) && { line: undefined }),
				...change,
				since,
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
