<script setup lang="ts">
import type { FileLines } from "@mergemap/review";

/** The lines a comment was written for, as they were on its commit. */
const { lines } = defineProps<{ lines: FileLines }>();
</script>

<template>
	<table class="code original-code">
		<caption class="visually-hidden">
			The code it was written for
		</caption>
		<thead class="visually-hidden">
			<tr>
				<th scope="col">Line</th>
				<th scope="col">Code</th>
			</tr>
		</thead>
		<tbody>
			<tr v-for="(text, index) in lines.lines" :key="index">
				<td class="code-number">{{ lines.firstLine + index }}</td>
				<td class="code-text">
					<code>{{ text.replace(/\r?\n$/, "") }}</code>
				</td>
			</tr>
		</tbody>
	</table>
</template>

<style>
.original-code {
	margin-block: var(--ui--spacing--xs);
	border: 1px solid var(--ui--base--line);
	background: var(--ui--base--page);
}

.code.original-code .code-number {
	padding-inline-end: var(--ui--spacing--sm);
}
</style>
