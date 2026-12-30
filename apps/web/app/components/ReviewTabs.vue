<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import { RouterLink } from "vue-router";

import { tabs, writeAddress } from "../review/address";
import type { Address, Tab } from "../review/address";
import type { Review } from "../review/provider";
import { resolveSelection } from "../review/selection";
import { tabDisplay } from "./tabs";

const { address, review } = defineProps<{ address: Address; review: Review }>();

/** Where a tab is. Review changes takes only what it can open, like an anchor of this comparison. */
function addressOf(tab: Tab) {
	const there = { ...address, tab };
	return writeAddress(tab === "review-changes" ? resolveSelection(review, there).address : there);
}

const bar = useTemplateRef("bar");
/** Which edges hide a tab. */
const hidden = ref({ start: false, end: false });
const more = computed(
	() => (["start", "end"] as const).filter((edge) => hidden.value[edge]).join(" ") || undefined,
);
/** A scroll position can be a fraction of a pixel short of its end. */
const ROUNDING = 1;
function look(): void {
	if (bar.value !== null) {
		const { scrollLeft, clientWidth, scrollWidth } = bar.value;
		hidden.value = {
			start: scrollLeft > ROUNDING,
			end: scrollLeft + clientWidth < scrollWidth - ROUNDING,
		};
	}
}
/**
 * Brings the open tab into view, or the one with the focus, clear of the fades. Only the bar
 * scrolls, and never the page.
 */
function showTab(): void {
	const tab = bar.value?.querySelector(":focus") ?? bar.value?.querySelector("[aria-current]");
	if (bar.value !== null && tab) {
		const room = Number.parseFloat(getComputedStyle(bar.value).scrollPaddingInlineStart);
		const edges = bar.value.getBoundingClientRect();
		const { left, right } = tab.getBoundingClientRect();
		const before = left - (edges.left + room);
		const after = right - (edges.right - room);
		const by = before < 0 ? before : Math.max(0, Math.min(after, before));
		bar.value.scrollBy({ left: by, behavior: "instant" });
	}
	look();
}
watch(() => address.tab, showTab, { flush: "post" });
let observer: ResizeObserver | undefined;
onMounted(() => {
	showTab();
	if (bar.value !== null) {
		observer = new ResizeObserver(showTab);
		observer.observe(bar.value);
	}
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
	<nav ref="bar" class="tabs" aria-label="Review" :data-more="more" @scroll.passive="look">
		<RouterLink
			v-for="tab in tabs"
			:key="tab"
			:to="addressOf(tab)"
			:aria-current="tab === address.tab ? 'page' : undefined"
		>
			<component :is="tabDisplay[tab].icon" :size="16" aria-hidden="true" />
			{{ tabDisplay[tab].label }}
			<small v-if="tab === 'review-changes'">{{ review.manifest.files.length }}</small>
		</RouterLink>
	</nav>
</template>
