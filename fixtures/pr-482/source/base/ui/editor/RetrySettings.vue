<script setup lang="ts">
import { computed } from "vue";

/** Whether a person may start a failed step again. */
const manual = defineModel<boolean>("manual", { default: true });

const hint = computed(() =>
	manual.value ? "A person can start the step again." : "A step that fails ends the workflow.",
);
</script>

<template>
	<section aria-labelledby="retry-heading">
		<h3 id="retry-heading">When a step fails</h3>
		<label><input v-model="manual" type="checkbox" /> Let a person start it again</label>
		<p>{{ hint }}</p>
	</section>
</template>
