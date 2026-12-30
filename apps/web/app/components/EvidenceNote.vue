<script setup lang="ts">
import { FlaskConical, Lightbulb, Ruler } from "@lucide/vue";
import type { Evidence } from "@mergemap/contracts";
import { computed } from "vue";

import type { CitedPlace } from "../review/places";

const { evidence, others } = defineProps<{
	evidence: Evidence;
	/** Why it isn't below a line, when it has none here. */
	message?: string;
	/** The other places it cites, in this file or in another. */
	others: Array<CitedPlace>;
	/** Whether the address selects it. */
	isSelected: boolean;
}>();
const emit = defineEmits<{ follow: [place: CitedPlace] }>();

const kinds = {
	check: { name: "Check", icon: FlaskConical },
	rule: { name: "Rule", icon: Ruler },
	hypothesis: { name: "Hypothesis", icon: Lightbulb },
} as const;
const kind = computed(() => kinds[evidence.kind]);
</script>

<template>
	<article
		class="evidence-note"
		:data-evidence="evidence.id"
		:aria-current="isSelected ? 'true' : undefined"
	>
		<component :is="kind.icon" :size="16" aria-hidden="true" />
		<div>
			<p><strong>{{ kind.name }}</strong> {{ evidence.summary }}</p>
			<p v-if="message" class="note-message">{{ message }}</p>
			<ul v-if="others.length > 0" class="place-links">
				<li v-for="place in others" :key="place.label">
					<button type="button" class="text-button" @click="emit('follow', place)">
						Also at {{ place.label }}
					</button>
				</li>
			</ul>
		</div>
	</article>
</template>

<style>
.evidence-note {
	display: grid;
	grid-template-columns: auto minmax(0, 1fr);
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--sm) var(--ui--spacing--md);
	border: 1px solid var(--ui--severity--warning);
	border-radius: var(--ui--base--radius);
	background: var(--ui--base--panel);
}

.evidence-note[aria-current] {
	outline: 1px solid var(--ui--severity--warning);
}

.evidence-note > svg {
	margin-block-start: 0.1875rem;
	color: var(--ui--severity--warning);
}
</style>
