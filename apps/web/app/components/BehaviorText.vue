<script setup lang="ts">
import type { BehaviorChange } from "@mergemap/contracts";

/** What one section of a description said before, and what it says now. */
defineProps<{ section: Pick<BehaviorChange, "baseText" | "proposedText"> }>();
</script>

<template>
	<p class="behavior-text is-removed">
		<span aria-hidden="true">−</span>
		<span class="visually-hidden">Before: </span>
		<del v-if="section.baseText !== null">{{ section.baseText }}</del>
		<em v-else>Undocumented</em>
	</p>
	<p class="behavior-text is-added">
		<span aria-hidden="true">+</span>
		<span class="visually-hidden">After: </span>
		<ins v-if="section.proposedText !== null">{{ section.proposedText }}</ins>
		<em v-else>No longer documented</em>
	</p>
</template>

<style>
.behavior-text {
	display: grid;
	grid-template-columns: 1rem minmax(0, 1fr);
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--xs) var(--ui--spacing--md);
}

.behavior-text.is-removed {
	background: var(--ui--removed--surface);
	color: var(--ui--removed--text);
}

.behavior-text.is-added {
	background: var(--ui--added--surface);
	color: var(--ui--added--text);
}

/* The text shows as it was recorded, with its own line breaks and spaces. */
.behavior-text > :is(del, ins) {
	text-decoration: none;
	white-space: pre-wrap;
}
</style>
