<script setup lang="ts">
import { ArrowDownRight, ChevronRight } from "@lucide/vue";
import type { BehaviorChange } from "@mergemap/contracts";
import { computed } from "vue";

import type { Scope } from "../review/address";
import { behaviorAt } from "../review/behavior";
import { citedPlaces } from "../review/places";
import type { CitedPlace } from "../review/places";
import type { Review } from "../review/provider";
import { entitiesAt } from "../review/selection";
import type { SelectedFile } from "../review/selection";

const { review, file, scope, names } = defineProps<{
	review: Review;
	file: SelectedFile;
	scope: Scope;
	/** What each file goes by. */
	names: Map<string, string>;
}>();
const emit = defineEmits<{ scope: [scope: Scope]; follow: [place: CitedPlace] }>();

const documents = computed(() => behaviorAt(review, file, scope));

const crumbs = computed(() =>
	(["system", "subsystem", "file"] as const).map((level) => {
		const owners = entitiesAt(review.manifest, file, level).map(({ name }) => name);
		return {
			level,
			isOwned: owners.length > 0,
			text:
				level === "file"
					? (names.get(file.fileId) ?? file.path)
					: owners.join(", ") || `No ${level}`,
		};
	}),
);

/** The lines a statement is about, then the evidence it rests on. */
function placesOf({ id, anchors, evidenceIds }: BehaviorChange) {
	return [
		...citedPlaces({ id, anchors }, names, review.manifest.files),
		...review.evidence
			.filter((evidence) => evidenceIds.includes(evidence.id))
			.flatMap((evidence) => citedPlaces(evidence, names, review.manifest.files))
			.map((place) => ({ ...place, label: `Evidence at ${place.label}` })),
	];
}
</script>

<template>
	<section class="diff" aria-labelledby="behavior-diff-title">
		<header class="diff-head">
			<h3 id="behavior-diff-title">Behavior diff</h3>
			<nav class="crumbs" aria-label="Behavior scope">
				<template v-for="({ level, text, isOwned }, index) in crumbs" :key="level">
					<ChevronRight v-if="index > 0" :size="14" aria-hidden="true" />
					<button
						type="button"
						:aria-current="scope === level ? 'true' : undefined"
						:disabled="!isOwned"
						:title="text"
						@click="emit('scope', level)"
					>
						{{ text }}
					</button>
				</template>
			</nav>
		</header>
		<div class="behavior">
			<p v-if="documents.length === 0" class="diff-message">No description change</p>
			<article v-for="{ kind, id, name, isNew, sections } in documents" :key="`${kind} ${id}`">
				<h4 v-if="documents.length > 1 || isNew">
					{{ kind === "file" ? (names.get(id) ?? name) : name }}
					<span v-if="isNew" class="badge">New</span>
				</h4>
				<div
					v-for="section in sections"
					:key="section.id"
					class="behavior-section"
					:data-behavior="section.id"
				>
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
					<ul v-if="placesOf(section).length > 0" class="place-links">
						<li v-for="place in placesOf(section)" :key="place.label">
							<button type="button" class="text-button" @click="emit('follow', place)">
								{{ place.label }}
								<ArrowDownRight :size="14" aria-hidden="true" />
							</button>
						</li>
					</ul>
				</div>
			</article>
		</div>
	</section>
</template>

<style>
.crumbs {
	display: flex;
	flex: 1 1 12rem;
	align-items: center;
	min-inline-size: 0;
	color: var(--ui--base--muted);
}

.crumbs > svg {
	flex-shrink: 0;
}

.crumbs > button {
	min-inline-size: 2.5rem;
	min-block-size: 2rem;
	padding: 0 var(--ui--spacing--sm);
	border: 0;
	border-radius: 0.3125rem;
	background: none;
	color: inherit;
	font: inherit;
	white-space: nowrap;
	text-overflow: ellipsis;
	overflow: hidden;
	cursor: pointer;
}

.crumbs > button:hover:enabled,
.crumbs > button[aria-current] {
	color: var(--ui--base--text);
}

.crumbs > button[aria-current] {
	font-weight: 650;
	text-decoration: underline;
	text-decoration-color: var(--ui--focus--ring);
	text-decoration-thickness: 2px;
	text-underline-offset: 0.375rem;
}

.crumbs > button:disabled {
	font-style: italic;
	cursor: not-allowed;
}

.behavior {
	display: grid;
	gap: var(--ui--spacing--lg);
	padding: var(--ui--spacing--md);
}

.behavior h4 {
	margin: 0 0 var(--ui--spacing--sm);
	font-size: var(--ui--typography--body);
	font-weight: 650;
	line-height: 1.25;
}

.behavior-section + .behavior-section {
	margin-block-start: var(--ui--spacing--md);
}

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

@media (pointer: coarse) {
	.crumbs > button {
		min-block-size: 2.75rem;
	}
}
</style>
