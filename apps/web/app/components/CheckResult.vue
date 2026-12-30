<script setup lang="ts">
import { Ban, CircleCheck, CircleDashed, CircleSlash, CircleX, TriangleAlert } from "@lucide/vue";
import type { CheckRun } from "@mergemap/contracts";

import { resultWords } from "../review/words";

/** A check's result in words, with an icon of its own. */
defineProps<{ result: CheckRun["result"] }>();

const icons = {
	pending: CircleDashed,
	passed: CircleCheck,
	failed: CircleX,
	warning: TriangleAlert,
	cancelled: Ban,
	skipped: CircleSlash,
} as const;
</script>

<template>
	<p class="check-result" :data-result="result">
		<component :is="icons[result]" :size="16" aria-hidden="true" />
		{{ resultWords[result] }}
	</p>
</template>

<style>
.check-result {
	display: inline-flex;
	align-items: center;
	gap: 0.375rem;
	color: var(--ui--base--muted);
	font-weight: 500;
}

.check-result[data-result="passed"] {
	color: var(--ui--added--text);
}

.check-result[data-result="failed"] {
	color: var(--ui--severity--error);
}

.check-result[data-result="warning"] {
	color: var(--ui--severity--warning);
}
</style>
