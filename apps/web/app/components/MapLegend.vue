<script setup lang="ts">
import type { EdgeChange } from "@mergemap/graph";
import { EDGE_DASH, edgeMarks } from "@mergemap/terrain";
import type { EdgeMark } from "@mergemap/terrain";

/** How much of a drawing's unit one length of a mark is. */
const MARK_SIZE = 4;

/** What a mark says, for each change that has one. */
const markWords: Partial<Record<EdgeChange, string>> = {
	added: "Added by this change",
	removed: "Removed by this change",
	"evidence-changed": "Its evidence changed",
};

const shapeOf = ({ lines }: EdgeMark): string =>
	lines
		.map((line) => `M${line.map(([x, y]) => `${x * MARK_SIZE},${y * MARK_SIZE}`).join("L")}`)
		.join("");
/** The one that's drawn first is over none, so the list goes the other way: added comes first. */
const marks = [...edgeMarks].reverse().map((mark) => ({
	words: markWords[mark.change],
	color: `var(--ui--terrain--${mark.color})`,
	shape: shapeOf(mark),
}));
</script>

<template>
	<details class="map-legend">
		<summary>What the lines mean</summary>
		<!-- Each line's words say what it means, so its drawing is hidden from a screen reader. -->
		<ul>
			<li>
				<svg viewBox="-20 -8 40 16" aria-hidden="true">
					<path d="M-18,0H12" />
					<path class="map-legend-arrow" d="M18,0L8,-4.5V4.5Z" />
				</svg>
				The arrow points at what's used
			</li>
			<li>
				<svg viewBox="-20 -8 40 16" aria-hidden="true"><path d="M-18,0H18" /></svg>
				Confirmed
			</li>
			<li>
				<svg viewBox="-20 -8 40 16" aria-hidden="true">
					<path d="M-18,0H18" :stroke-dasharray="EDGE_DASH.join()" />
				</svg>
				Not confirmed, or unknown on the head
			</li>
			<li v-for="{ words, color, shape } in marks" :key="shape" :style="{ '--line': color }">
				<svg viewBox="-20 -8 40 16" aria-hidden="true">
					<path d="M-18,0H-6.5M6.5,0H18" />
					<path class="map-legend-mark" :d="shape" />
				</svg>
				{{ words }}
			</li>
			<li>
				<svg viewBox="-20 -8 40 16" aria-hidden="true"><path d="M-18,0H18" /></svg>
				No mark: unchanged, or not known to have changed
			</li>
			<li>
				<svg viewBox="-20 -8 40 16" aria-hidden="true">
					<path class="map-legend-selected" d="M-18,0H18" />
				</svg>
				Thicker: connected to what's selected
			</li>
		</ul>
	</details>
</template>

<style>
.map-legend > summary {
	inline-size: fit-content;
	padding-block: var(--ui--spacing--xs);
	border-radius: 0.3125rem;
	cursor: pointer;
}

.map-legend > ul {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(min(17rem, 100%), 1fr));
	gap: var(--ui--spacing--xs) var(--ui--spacing--xl);
	margin: var(--ui--spacing--sm) 0;
	padding: 0;
	list-style: none;
}

.map-legend li {
	--line: var(--ui--terrain--edge);

	display: flex;
	align-items: center;
	gap: var(--ui--spacing--sm);
}

/* On the map's own ground, so each look has the contrast it has there. */
.map-legend svg {
	flex: none;
	inline-size: 2.5rem;
	block-size: 1rem;
	border-radius: 0.1875rem;
	background: var(--ui--terrain--background);
	fill: none;
	stroke: var(--line);
	stroke-width: 1.25;
}

.map-legend .map-legend-arrow {
	fill: var(--line);
	stroke: none;
}

.map-legend .map-legend-mark {
	stroke-width: 1.75;
}

.map-legend .map-legend-selected {
	stroke: var(--ui--terrain--edgeActive);
	stroke-width: 2;
}

@media (pointer: coarse) {
	.map-legend > summary {
		padding-block: var(--ui--spacing--md);
	}
}
</style>
