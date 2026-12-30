<script setup lang="ts">
import { retryDefaults } from "@server/storage/config";
import { computed } from "vue";

import SliderInput from "../design-system/SliderInput.vue";

/** How many times a step may run, or nothing for the server's default. */
const runs = defineModel<number>("runs");

const shown = computed({
	get: () => runs.value ?? retryDefaults.runs,
	set: (value) => {
		runs.value = value === retryDefaults.runs ? undefined : value;
	},
});
const hint = computed(() =>
	shown.value === 1 ? "A step that fails ends the workflow." : `A step runs ${shown.value} times at most.`,
);
</script>

<template>
	<section aria-labelledby="retry-heading">
		<h3 id="retry-heading">When a step fails</h3>
		<SliderInput v-model="shown" :from="1" :to="10" :description="hint" />
	</section>
</template>
