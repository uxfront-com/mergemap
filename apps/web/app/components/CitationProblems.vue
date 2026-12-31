<script setup lang="ts">
/** The citations of behavior descriptions that have no link, each a sentence with its reason. */
defineProps<{ problems: Array<string> }>();
</script>

<template>
	<details class="citation-problems">
		<summary>Citations without a link: {{ problems.length }}</summary>
		<ul>
			<li v-for="problem in problems" :key="problem">{{ problem }}</li>
		</ul>
	</details>
</template>

<style>
.citation-problems > summary {
	inline-size: fit-content;
	padding-block: var(--ui--spacing--xs);
	border-radius: 0.3125rem;
	cursor: pointer;
}

/* The reader keeps its room under a long list. */
.citation-problems > ul {
	max-block-size: 40vh;
	margin: var(--ui--spacing--sm) 0 0;
	padding-inline-start: var(--ui--spacing--xl);
	overflow-y: auto;
	overflow-wrap: anywhere;
}

@media (pointer: coarse) {
	.citation-problems > summary {
		padding-block: var(--ui--spacing--md);
	}
}
</style>
