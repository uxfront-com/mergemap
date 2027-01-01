<script setup lang="ts">
import type { ReviewPath } from "@mergemap/contracts";
import { computed } from "vue";

import type { Review } from "../review/provider";
import { gapsAt, linksOf } from "../review/routes";
import type { StopLink } from "../review/routes";
import { counted, routeLabel } from "../review/words";

/** Says why the open step is on its route, which links join it there and what isn't known. */
const { review, route, step, names } = defineProps<{
	review: Review;
	route: ReviewPath;
	/** The open step, from 0. */
	step: number;
	/** What each file goes by. */
	names: Map<string, string>;
}>();

/** How many links show before the rest would push the diff away. */
const MAX_OPEN_LINKS = 3;

const linksAt = linksOf(review, names);
const stop = computed(() => route.stops[step]);
const links = computed(() => linksAt(route, step));
const gaps = computed(() => gapsAt(review, route.id, stop.value?.fileId ?? ""));
const textOf = ({ sentence, dependence }: StopLink): string =>
	dependence === undefined ? sentence : `${sentence} ${dependence}`;
</script>

<template>
	<section class="route-stop" aria-labelledby="route-stop-title">
		<header>
			<h3 id="route-stop-title">{{ route.question }}</h3>
			<span class="route-origin">{{ routeLabel(route, review.teaching) }}</span>
		</header>
		<p>{{ stop?.reason }}</p>
		<p v-if="links.led" class="route-link" :data-edge="links.led.edge.id">
			Link that led here: {{ textOf(links.led) }}
		</p>
		<component
			:is="links.others.length > MAX_OPEN_LINKS ? 'details' : 'div'"
			v-if="links.others.length > 0"
			:key="step"
			class="route-links"
		>
			<component :is="links.others.length > MAX_OPEN_LINKS ? 'summary' : 'p'">
				{{ counted(links.others.length, links.led ? "other link" : "link") }} on this route
			</component>
			<ul>
				<li v-for="link in links.others" :key="link.edge.id" :data-edge="link.edge.id">
					{{ textOf(link) }}
				</li>
			</ul>
		</component>
		<div v-if="gaps.length > 0" class="route-gaps">
			<p>Not known at this step</p>
			<ul>
				<li v-for="{ text } in gaps" :key="text">{{ text }}</li>
			</ul>
		</div>
	</section>
</template>

<style>
.route-stop {
	display: grid;
	gap: var(--ui--spacing--xs);
	padding: var(--ui--spacing--md);
	border-block-end: 1px solid var(--ui--base--line);
}

.route-stop > header {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--ui--spacing--xs) var(--ui--spacing--sm);
}

.route-link,
.route-links,
.route-gaps {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.route-gaps > p {
	color: var(--ui--severity--warning);
}

.route-stop ul {
	margin: 0;
	padding-inline-start: var(--ui--spacing--lg);
}

.route-links > summary {
	inline-size: fit-content;
	min-block-size: 1.5rem;
	border-radius: 0.3125rem;
	cursor: pointer;
}

@media (pointer: coarse) {
	.route-links > summary {
		padding-block: var(--ui--spacing--md);
	}
}
</style>
