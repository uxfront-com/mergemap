<script setup lang="ts">
import type { SnapshotManifest } from "@mergemap/contracts";
import { computed } from "vue";

import { undrawnNote } from "../review/coverage";
import type { UndrawnGroup } from "../review/map-text";

const { manifest, groups } = defineProps<{
	manifest: SnapshotManifest;
	groups: Array<UndrawnGroup>;
}>();

const count = computed(() =>
	groups.reduce((total, { connections }) => total + connections.length, 0),
);
const note = computed(() => undrawnNote(manifest, count.value));
</script>

<template>
	<details class="undrawn">
		<summary>Connections not drawn: {{ count }}</summary>
		<template v-for="{ reason, connections } in groups" :key="reason">
			<h4>{{ reason }}</h4>
			<ul>
				<li v-for="{ id, sentence } in connections" :key="id">{{ sentence }}</li>
			</ul>
		</template>
		<p v-if="note">{{ note }}</p>
	</details>
</template>

<style>
.undrawn > summary {
	inline-size: fit-content;
	padding-block: var(--ui--spacing--xs);
	border-radius: 0.3125rem;
	cursor: pointer;
}

.undrawn > :is(h4, ul, p) {
	margin: var(--ui--spacing--sm) 0 0;
}

.undrawn > h4 {
	color: var(--ui--base--text);
	font-size: var(--ui--typography--small);
	font-weight: 650;
	line-height: 1.25;
}

.undrawn > ul {
	padding-inline-start: var(--ui--spacing--xl);
}

@media (pointer: coarse) {
	.undrawn > summary {
		padding-block: var(--ui--spacing--md);
	}
}
</style>
