<script setup lang="ts">
import { computed, ref } from "vue";

import RetrySettings from "./RetrySettings.vue";

const { failures } = defineProps<{ failures: number }>();

/** How many times the step may run, or nothing for the server's default. */
const runs = defineModel<number>("runs");

const open = ref(false);
const label = computed(() => `Run ${failures + 1}`);
</script>

<template>
	<span v-if="failures > 0" class="attempt-badge">
		<button type="button" :aria-expanded="open" @click="open = !open">{{ label }}</button>
		<RetrySettings v-if="open" v-model:runs="runs" />
	</span>
</template>
