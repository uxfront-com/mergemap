<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";

import { writeAddress } from "../review/address";
import { counted } from "../review/words";
import { useReviewProvider } from "../stores/review";
import AccountBar from "./AccountBar.vue";

/** The page of every address that isn't a review's, `/` included. */
const route = useRoute();
const { start: given, account } = useReviewProvider();

const linkTo = (reviewId: string) =>
	writeAddress({ reviewId, selection: { scope: "file", view: "plan" } });
/** The review to start with, once it's known. */
const start = computed(() => {
	const review = given.value;
	return review && { label: review.label, to: linkTo(review.reviewId) };
});

/** The reviews this browser holds unsent work of, for who is signed in. */
const unsent = ref<Array<{ reviewId: string; count: number }>>([]);
watch(
	() => account?.viewer.value,
	async (viewer) => {
		unsent.value = account && viewer ? await account.unsent() : [];
	},
	{ immediate: true },
);
</script>

<template>
	<main class="page">
		<h1>Mergemap</h1>
		<AccountBar v-if="account" :account="account" />
		<p v-if="route.path !== '/'" role="alert">There is nothing at “{{ route.path }}”.</p>
		<p>
			Open a review by its address<template v-if="start"
				>, or start with <RouterLink :to="start.to">{{ start.label }}</RouterLink></template
			>.
		</p>
		<p v-if="account?.viewer.value === null">
			<RouterLink class="action-link" to="/sign-in">Sign in</RouterLink>
		</p>
		<section v-if="unsent.length > 0" aria-labelledby="unsent-title">
			<h2 id="unsent-title">Reviews with unsent work</h2>
			<ul class="rows">
				<li v-for="{ reviewId, count } in unsent" :key="reviewId" class="row">
					<RouterLink class="line-link" :to="linkTo(reviewId)">{{ reviewId }}</RouterLink>
					<p class="row-meta">{{ counted(count, "thing") }} not on Mergemap yet</p>
				</li>
			</ul>
		</section>
	</main>
</template>
