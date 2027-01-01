<script setup lang="ts">
import { ChevronLeft, ChevronRight } from "@lucide/vue";
import type { ReviewPath } from "@mergemap/contracts";
import { UiButton } from "@mergemap/ui";
import { computed, nextTick, useTemplateRef } from "vue";

import type { Review } from "../review/provider";
import { placeOf, stepAt } from "../review/routes";
import type { StepPlace } from "../review/routes";
import type { Selected } from "../review/selection";
import { stepText } from "../review/words";

/** Goes from step to step of the chosen route, and on to the next route. */
const { review, route, selected, open } = defineProps<{
	review: Review;
	route: ReviewPath;
	selected: Selected;
	/** Opens a step, and is done once the page shows it. */
	open: (place: StepPlace) => Promise<void>;
}>();

/** The open step, from 0. Nothing while the open file isn't on the route, or there's none. */
const step = computed(() => stepAt(route, selected.file?.fileId, selected.line));
const isLast = computed(() => step.value === route.stops.length - 1);
const nextRoute = computed(
	() => review.paths[review.paths.findIndex(({ id }) => id === route.id) + 1],
);

const steps = useTemplateRef("steps");
/** A pressed button that goes away or can't go on loses the focus, so another control takes it. */
async function go(to: ReviewPath | undefined, index: number): Promise<void> {
	const stop = to?.stops[index];
	if (to === undefined || stop === undefined) {
		return;
	}
	await open(placeOf(review.manifest.files, to, stop));
	await nextTick();
	const { activeElement } = document;
	const isKept = activeElement?.matches(":enabled") && steps.value?.contains(activeElement);
	if (!isKept) {
		const next = steps.value?.querySelector<HTMLElement>("button:enabled") ?? steps.value;
		next?.focus({ preventScroll: true });
	}
}
</script>

<template>
	<div ref="steps" class="route-steps" role="group" aria-label="Steps of the route" tabindex="-1">
		<UiButton v-if="step === undefined" label="Go to step 1" @click="go(route, 0)" />
		<template v-else>
			<UiButton
				label="Previous step"
				title="Previous step"
				icon-only
				:disabled="step === 0"
				@click="go(route, step - 1)"
			>
				<template #icon><ChevronLeft :size="16" /></template>
			</UiButton>
			<p>{{ stepText(step, route) }}</p>
			<!-- One button, so it keeps the focus when it starts to lead to another route. -->
			<UiButton
				:label="isLast ? 'Next route' : 'Next step'"
				:title="isLast ? undefined : 'Next step'"
				:icon-only="!isLast"
				:disabled="isLast && nextRoute === undefined"
				@click="isLast ? go(nextRoute, 0) : go(route, step + 1)"
			>
				<template #icon><ChevronRight :size="16" /></template>
			</UiButton>
		</template>
	</div>
</template>

<style>
.route-steps {
	display: flex;
	align-items: center;
	gap: var(--ui--spacing--sm);
}

.route-steps > p {
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}
</style>
