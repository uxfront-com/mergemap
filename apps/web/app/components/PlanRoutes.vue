<script setup lang="ts">
import { ChevronDown, ChevronRight } from "@lucide/vue";
import type { ReviewPath, ReviewPathStop } from "@mergemap/contracts";
import { computed, onMounted, ref, useId, useTemplateRef, watch } from "vue";

import type { Selection } from "../review/address";
import type { Review } from "../review/provider";
import {
	gapsOfRoute,
	hasUnanalyzed,
	isFinished,
	placeOf,
	progressOf,
	stepAt,
} from "../review/routes";
import type { Selected } from "../review/selection";
import { counted, finishedText, routeLabel } from "../review/words";
import FileLabel from "./FileLabel.vue";

/** Every route of a review by its question, with the steps of one of them. */
const { review, routes, selected, marked, isSearching, isKept, describe } = defineProps<{
	review: Review;
	/** The routes that the search and the filters leave. */
	routes: Array<ReviewPath>;
	selected: Selected;
	marked: ReadonlySet<string>;
	/** Whether a search or a filter is on. */
	isSearching: boolean;
	/** Whether the search and the filters leave a file. */
	isKept: (fileId: string) => boolean;
	/** What a row says of a file. */
	describe: (
		fileId: string,
	) => Omit<InstanceType<typeof FileLabel>["$props"], "detail"> & { detail?: string };
}>();
const emit = defineEmits<{ select: [change: Partial<Selection>] }>();

const id = useId();
const { files } = review.manifest;
const mayLackFiles = hasUnanalyzed(review);

/** The chosen route, closed by its own question. It stays the chosen one. */
const folded = ref<string>();
/** The one route whose steps show: the chosen one, or the first while none of these is chosen. */
const shown = computed(() => routes.find((route) => route.id === selected.path?.id) ?? routes[0]);

const rows = computed(() =>
	routes.map((route) => {
		const isOpen = route === shown.value && folded.value !== route.id;
		return {
			route,
			isOpen,
			isChosen: route.id === selected.path?.id,
			progress: progressOf(files, route, marked),
			matching: isSearching ? route.stops.filter(({ fileId }) => isKept(fileId)).length : 0,
			steps: isOpen ? stepsOf(route) : [],
			gaps: isOpen ? gapsOfRoute(review, route.id) : [],
		};
	}),
);
function stepsOf(route: ReviewPath) {
	const open = stepAt(route, selected.file?.fileId, selected.line);
	return route.stops
		.map((stop, index) => ({ stop, number: index + 1, isOpen: index === open }))
		.filter(({ stop }) => isKept(stop.fileId));
}

/** Chooses a route, and moves the open file to its line there. The chosen one folds and opens. */
function choose(route: ReviewPath): void {
	if (route.id === selected.path?.id) {
		folded.value = folded.value === route.id ? undefined : route.id;
		return;
	}
	const step = stepAt(route, selected.file?.fileId, selected.line);
	const stop = step === undefined ? undefined : route.stops[step];
	if (stop === undefined) {
		emit("select", { pathId: route.id });
		return;
	}
	// Without the file, which is open already: naming it would leave the list on a narrow page.
	const { pathId, line, anchorId } = placeOf(files, route, stop);
	emit("select", { pathId, line, anchorId });
}
const openStep = (route: ReviewPath, stop: ReviewPathStop) =>
	emit("select", placeOf(files, route, stop));

const list = useTemplateRef("list");
// The steps that close above a question move it, and the bar goes on to rows out of view.
watch(
	() => [selected.path?.id, selected.file?.fileId, selected.line] as const,
	([pathId], [before]) => {
		if (pathId !== before) {
			folded.value = undefined;
		}
		const part = pathId === before ? '[aria-current="step"]' : "[aria-current=true] > h3";
		list.value?.querySelector(part)?.scrollIntoView({ block: "nearest", behavior: "instant" });
	},
	{ flush: "post" },
);
// The list alone scrolls to the open step. A narrow page, which scrolls as a whole, stays.
onMounted(() => {
	const scroller = list.value?.closest(".navigator-list");
	const row = list.value?.querySelector('[aria-current="step"]');
	if (scroller && row) {
		const past = row.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
		scroller.scrollTop += Math.max(0, past);
	}
});
</script>

<template>
	<div ref="list" class="plan-routes">
		<p class="plan-count">
			<template v-if="isSearching">{{ routes.length }} of </template
			>{{ counted(review.paths.length, "route") }}
		</p>
		<p v-if="mayLackFiles" class="plan-note">
			Some changed files weren't analyzed whole, so a file that leads to one of these routes may be
			missing.
		</p>
		<!-- A group and no region, since a review can have hundreds. -->
		<div
			v-for="{ route, isOpen, isChosen, progress, matching, steps, gaps } in rows"
			:key="route.id"
			class="nav-section"
			role="group"
			:data-route="route.id"
			:aria-labelledby="`${id}-${route.id}`"
			:aria-current="isChosen ? 'true' : undefined"
		>
			<h3>
				<button
					type="button"
					class="nav-row plan-question"
					:aria-expanded="isOpen"
					@click="choose(route)"
				>
					<component :is="isOpen ? ChevronDown : ChevronRight" :size="16" aria-hidden="true" />
					<span class="plan-text">
						<span :id="`${id}-${route.id}`">{{ route.question }}</span>
						<small>
							<span class="plan-origin">{{ routeLabel(route, review.teaching) }}</span
							><span class="visually-hidden">, </span>
							<span>{{ progress.done }} of {{ progress.total }} reviewed</span>
							<template v-if="isSearching && !isOpen">
								<span class="visually-hidden">, </span>
								<span>{{ counted(matching, "step matches", "steps match") }}</span>
							</template>
						</small>
					</span>
				</button>
			</h3>
			<div v-if="isOpen">
				<p v-if="isFinished(progress)" class="plan-note">{{ finishedText(progress.outside) }}</p>
				<p v-for="{ text } in gaps" :key="text" class="plan-note">{{ text }}</p>
				<ol>
					<li v-for="{ stop, number, isOpen: isCurrent } in steps" :key="number">
						<button
							type="button"
							class="nav-row"
							:data-file="stop.fileId"
							:aria-current="isCurrent ? 'step' : undefined"
							@click="openStep(route, stop)"
						>
							<span class="plan-step" aria-hidden="true">{{ number }}</span>
							<FileLabel v-bind="describe(stop.fileId)" :detail="stop.reason" />
						</button>
					</li>
				</ol>
			</div>
		</div>
	</div>
</template>

<style>
.plan-count {
	padding: var(--ui--spacing--xs) var(--ui--spacing--sm);
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.plan-note {
	padding: var(--ui--spacing--xs) var(--ui--spacing--sm);
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
	overflow-wrap: anywhere;
}

/* Closed ones read as one list, and the open one stands apart with its steps. */
.plan-routes > .nav-section + .nav-section {
	margin-block-start: var(--ui--spacing--xs);
}

.plan-routes > .nav-section:has(> div) {
	padding-block-end: var(--ui--spacing--md);
}

.nav-row.plan-question {
	align-items: flex-start;
	font-weight: 650;
}

.nav-section[aria-current] .plan-question {
	color: var(--ui--focus--ring);
}

.plan-question > svg {
	flex-shrink: 0;
	margin-block-start: 0.125rem;
	color: var(--ui--base--muted);
}

/* A question can hold a whole path, which has to break on a narrow page. */
.plan-text {
	display: grid;
	flex: 1;
	gap: 0.125rem;
	min-inline-size: 0;
	overflow-wrap: anywhere;
}

.plan-text > small {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0.125rem var(--ui--spacing--sm);
}

.plan-origin,
.route-origin {
	padding: 0 0.375rem;
	border: 1px solid var(--ui--base--edge);
	border-radius: 0.375rem;
	color: var(--ui--base--text);
	font-size: var(--ui--typography--small);
	font-weight: 400;
}

.plan-step {
	flex-shrink: 0;
	min-inline-size: 1.25rem;
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
	font-variant-numeric: tabular-nums;
	text-align: end;
}
</style>
