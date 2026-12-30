<script setup lang="ts">
import type { View } from "@mergemap/terrain";
import { computed, ref, shallowRef, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";

import DecisionDialog from "../../../components/DecisionDialog.vue";
import ReviewChanges from "../../../components/ReviewChanges.vue";
import ReviewTabs from "../../../components/ReviewTabs.vue";
import { tabDisplay } from "../../../components/tabs";
import { writeAddress } from "../../../review/address";
import { noFilter } from "../../../review/navigator";
import { useReviewStore } from "../../../stores/review";
import { useSelectionStore } from "../../../stores/selection";
import { useWorkStore } from "../../../stores/work";
import type { Decision } from "../../../stores/work";

/** How much of a revision's ID is enough to tell it by. */
const shortRevision = 7;

const route = useRoute();
const router = useRouter();
const reviews = useReviewStore();
const selection = useSelectionStore();
const work = useWorkStore();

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
/** What narrows the navigator, which the page keeps for the same reason. */
const filter = ref(noFilter());
watch(
	() => review.value?.manifest,
	() => {
		mapView.value = undefined;
		filter.value = noFilter();
	},
);

const isDeciding = ref(false);
const verdicts: Record<Decision["kind"], string> = {
	approve: "Approved",
	comment: "Commented",
	"request-changes": "Changes requested",
};
const decided = computed(() => {
	const { decision } = work.notes;
	return decision && `${verdicts[decision.kind]} at ${decision.head.slice(0, shortRevision)}`;
});
const unreviewed = computed(
	() => review.value?.manifest.files.filter(({ fileId }) => !work.marked.has(fileId)).length ?? 0,
);
async function decide(kind: Decision["kind"], body: string): Promise<void> {
	await work.decide(kind, body);
	isDeciding.value = false;
}

/** Whether the page is the reader, whose parts stay in place around what scrolls. */
const isReading = computed(
	() => tab.value === "review-changes" && !ambiguous.value && selection.selected !== undefined,
);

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
	<div class="app" :class="{ 'is-fixed': isReading }">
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
		<template v-else-if="review && selection.selected && work.isRead">
			<ReviewTabs :address="selection.address" :file-count="review.manifest.files.length" />
			<main :class="isReading ? 'reading' : 'page'">
				<div v-if="!work.saving || selection.problems.length > 0" class="alerts">
					<p v-if="!work.saving" role="alert">
						This browser can't save your work. It's kept until you close this page.
					</p>
					<p v-for="problem in selection.problems" :key="problem.message" role="alert">
						{{ problem.message }}
					</p>
				</div>
				<template v-if="tab">
					<!-- The reader needs the room, and its tab names it already. -->
					<h2 :class="{ 'visually-hidden': isReading }">{{ tabDisplay[tab].label }}</h2>
					<ReviewChanges
						v-if="tab === 'review-changes'"
						:key="review.manifest.snapshotId"
						v-model:map-view="mapView"
						v-model:filter="filter"
						:review="review"
						:selected="selection.selected"
						:decided="decided"
						@finish="isDeciding = true"
					/>
					<p v-else>This tab has no content yet.</p>
				</template>
			</main>
			<DecisionDialog
				:open="isDeciding"
				:decision="work.notes.decision"
				:findings="review.evidence"
				:unreviewed="unreviewed"
				:is-saved="work.saving"
				@close="isDeciding = false"
				@save="decide"
			/>
		</template>
		<main v-else class="page">
			<p role="status">Opening the review…</p>
		</main>
	</div>
</template>
