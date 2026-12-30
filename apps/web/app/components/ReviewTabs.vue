<script setup lang="ts">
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
</script>

<template>
	<nav class="tabs" aria-label="Review">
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
