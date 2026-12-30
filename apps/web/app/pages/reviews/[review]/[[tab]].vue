<script setup lang="ts">
import { computed, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import ReviewTabs from "../../../components/ReviewTabs.vue";
import SelectedList from "../../../components/SelectedList.vue";
import { tabDisplay } from "../../../components/tabs";
import { writeAddress } from "../../../review/address";
import { useReviewStore } from "../../../stores/review";
import { useSelectionStore } from "../../../stores/selection";

/** How much of a revision's ID is enough to tell it by. */
const shortRevision = 7;

const route = useRoute();
const router = useRouter();
const reviews = useReviewStore();
const selection = useSelectionStore();

const review = computed(() =>
	reviews.state.status === "ready" ? reviews.state.review : undefined,
);
const revisions = computed(() => {
	const comparison = review.value?.manifest.comparison;
	return comparison && [comparison.base, comparison.head].map((id) => id.slice(0, shortRevision));
});
const tab = computed(() => selection.address.tab);

/** An address with two comparisons doesn't say which revisions to open, so the app opens neither. */
const ambiguous = computed(() => selection.problems.find(({ part }) => part === "comparison"));

watch(
	() => [selection.address.reviewId, route.query.comparison] as const,
	([reviewId]) => {
		if (ambiguous.value === undefined) {
			void reviews.open(reviewId, selection.address.selection.comparisonId);
		}
	},
	{ immediate: true },
);

// Each place has one address. An address with a problem stays as it is, for the reader to see.
watch(
	() =>
		selection.selected !== undefined && selection.problems.length === 0
			? writeAddress(selection.address)
			: undefined,
	(address) => {
		if (address !== undefined && router.resolve(address).fullPath !== route.fullPath) {
			void router.replace(address);
		}
	},
	{ immediate: true },
);
</script>

<template>
	<header class="top">
		<RouterLink class="home" to="/">Mergemap</RouterLink>
		<h1>{{ selection.address.reviewId }}</h1>
		<p v-if="revisions && !ambiguous">
			From <code>{{ revisions[0] }}</code> to <code>{{ revisions[1] }}</code>
		</p>
	</header>
	<main v-if="ambiguous" class="page">
		<p role="alert">{{ ambiguous.message }}</p>
	</main>
	<main v-else-if="reviews.state.status === 'not-found'" class="page">
		<p role="alert">{{ reviews.state.message }}</p>
	</main>
	<main v-else-if="reviews.state.status === 'failed'" class="page">
		<p role="alert">This review can't be opened. {{ reviews.state.message }}</p>
		<!-- A plain link loads the page again, since a browser may keep a failed import. -->
		<p><a :href="route.fullPath">Try again</a></p>
	</main>
	<template v-else-if="review && selection.selected">
		<ReviewTabs :address="selection.address" :file-count="review.manifest.files.length" />
		<main class="page">
			<p v-for="problem in selection.problems" :key="problem.message" role="alert">
				{{ problem.message }}
			</p>
			<template v-if="tab">
				<h2>{{ tabDisplay[tab].label }}</h2>
				<p>This tab has no content yet.</p>
				<SelectedList v-if="tab === 'review-changes'" :selected="selection.selected" />
			</template>
		</main>
	</template>
	<main v-else class="page">
		<p role="status">Opening the review…</p>
	</main>
</template>
