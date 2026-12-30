<script setup lang="ts">
import { RouterLink, useRoute } from "vue-router";

import { writeAddress } from "../review/address";

const route = useRoute();
const sample = writeAddress({ reviewId: "pr-482", selection: { scope: "file", view: "plan" } });
</script>

<template>
	<main class="page">
		<h1>Mergemap</h1>
		<p v-if="route.path !== '/'" role="alert">There is nothing at “{{ route.path }}”.</p>
		<p>
			Open a review by its address, or start with
			<RouterLink :to="sample">the sample review</RouterLink>.
		</p>
	</main>
</template>
