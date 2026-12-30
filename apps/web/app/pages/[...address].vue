<script setup lang="ts">
import { computed } from "vue";
import { RouterLink, useRoute } from "vue-router";

import { writeAddress } from "../review/address";
import { useReviewProvider } from "../stores/review";

const route = useRoute();
const provider = useReviewProvider();
/** The review to start with, once it's known. */
const start = computed(() => {
	const review = provider.start.value;
	return (
		review && {
			label: review.label,
			to: writeAddress({
				reviewId: review.reviewId,
				selection: { scope: "file", view: "plan" },
			}),
		}
	);
});
</script>

<template>
	<main class="page">
		<h1>Mergemap</h1>
		<p v-if="route.path !== '/'" role="alert">There is nothing at “{{ route.path }}”.</p>
		<p>
			Open a review by its address<template v-if="start"
				>, or start with <RouterLink :to="start.to">{{ start.label }}</RouterLink></template
			>.
		</p>
	</main>
</template>
