<script setup lang="ts">
import type { TerrainPoint, View } from "@mergemap/terrain";
import { computed, shallowRef, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import ImpactMap from "../../../components/ImpactMap.vue";
import ReviewTabs from "../../../components/ReviewTabs.vue";
import SelectedList from "../../../components/SelectedList.vue";
import { tabDisplay } from "../../../components/tabs";
import { writeAddress } from "../../../review/address";
import { mapSelection } from "../../../review/map-selection";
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

/** Where the map's camera is. The page keeps it, so it's still there after another tab. */
const mapView = shallowRef<View>();
watch(
	() => review.value?.manifest,
	() => (mapView.value = undefined),
);

function openPoint(point: TerrainPoint): void {
	const { fileId } = selection.address.selection;
	const opened = review.value && mapSelection(review.value.manifest, point, fileId);
	if (opened !== undefined) {
		void selection.select(opened);
	}
}

/** An address with two comparisons doesn't say which revisions to show, so the page shows neither. */
const ambiguous = computed(() => selection.problems.find(({ part }) => part === "comparison"));

watch(
	[() => selection.address.reviewId, () => selection.address.selection.comparisonId],
	([reviewId, comparisonId]) => void reviews.open(reviewId, comparisonId),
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
				<template v-if="tab === 'review-changes'">
					<ImpactMap
						:key="review.manifest.snapshotId"
						v-model:view="mapView"
						:manifest="review.manifest"
						:selected-file-id="selection.selected.file?.fileId"
						:scope="selection.selected.scope"
						@select="openPoint"
					/>
					<SelectedList :selected="selection.selected" />
				</template>
				<p v-else>This tab has no content yet.</p>
			</template>
		</main>
	</template>
	<main v-else class="page">
		<p role="status">Opening the review…</p>
	</main>
</template>
