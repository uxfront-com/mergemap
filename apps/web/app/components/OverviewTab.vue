<script setup lang="ts">
import type { TerrainPoint, View as MapView } from "@mergemap/terrain";
import { UiButton } from "@mergemap/ui";
import { computed, nextTick, ref, useTemplateRef } from "vue";
import { RouterLink } from "vue-router";

import type { Selection } from "../review/address";
import { isSinceOpen } from "../review/comparisons";
import { coverageLine, rootCoverages } from "../review/coverage";
import { countsOf, filesIn, findingsOn } from "../review/impact";
import type { Place } from "../review/impact";
import { reviewNames } from "../review/map-text";
import { nextUnreviewed, orderOf } from "../review/navigator";
import { isReadOnly } from "../review/opened";
import type { Review } from "../review/provider";
import { checkWords } from "../review/provider-check";
import { openingOf } from "../review/routes";
import type { Selected } from "../review/selection";
import { counted, dateText, findingsText } from "../review/words";
import { useFindingsStore } from "../stores/findings";
import { useReviewProvider } from "../stores/review";
import { useSelectionStore } from "../stores/selection";
import { useSyncStore } from "../stores/sync";
import { useWorkStore } from "../stores/work";
import ImpactDetails from "./ImpactDetails.vue";
import ImpactMap from "./ImpactMap.vue";
import SyncStatus from "./SyncStatus.vue";

const { review, selected, decided, decideAgain } = defineProps<{
	/** One snapshot for as long as this is mounted, so the page keys it by its ID. */
	review: Review;
	selected: Selected;
	/** The saved decision in words, with its revision. */
	decided?: string;
	/** The decision on an earlier commit, which has to be made again. */
	decideAgain?: string;
}>();
const emit = defineEmits<{ finish: [] }>();
const mapView = defineModel<MapView>("mapView");

const provider = useReviewProvider();
const selection = useSelectionStore();
const work = useWorkStore();
const findings = useFindingsStore();
const sync = useSyncStore();
const decisionStanding = computed(() => sync.ofDecision(decided !== undefined));

const { files } = review.manifest;
const names = reviewNames(review);
const isWhole = review.manifest === review.full;
const readOnly = isReadOnly(review);
const isSince = isSinceOpen(review);
const changedLines = Object.fromEntries(
	files.flatMap(({ fileId, changedLines: lines }) =>
		lines === undefined ? [] : [[fileId, lines.added + lines.removed]],
	),
);

const counts = countsOf(review);
const filesCheck = review.providerCheck && checkWords(review.providerCheck);
const countTexts = [
	counted(counts.systems, "system"),
	`${counts.touched} of ${counted(counts.subsystems, "subsystem")} touched`,
	counted(counts.files, "file"),
	// Nothing looked for findings in these changes, which isn't that they have none.
	...(isSince ? [] : [counted(counts.findings, "finding")]),
	`${counted(counts.unresolved, "file")} with unresolved coverage`,
	...(filesCheck?.as === "count" ? [filesCheck.text] : []),
];
const analyzed = coverageLine(review.manifest);
const roots = rootCoverages(review.manifest);
const opened = computed(() => {
	const { pullRequest } = review;
	return (
		pullRequest &&
		`#${pullRequest.number} by ${pullRequest.author}, opened ${dateText(pullRequest.openedAt)}`
	);
});

/** The area comes first. The file stays the one that Review changes has open. */
const file = computed(() => (selected.area === undefined ? selected.file : undefined));
const place = computed<Place | undefined>(
	() =>
		selected.area ??
		(file.value && {
			kind: "file",
			id: file.value.fileId,
			name: names.get(file.value.fileId) ?? file.value.path,
		}),
);

const details = useTemplateRef("details");
/** What a point chosen on the map opened, since the focus stays on the map. */
const announced = ref("");
/** Opens a place from the details, whose list then gives way to it, and takes the focus along. */
async function open(change: Partial<Selection>): Promise<void> {
	announced.value = "";
	await selection.select(change);
	await nextTick();
	details.value?.focus();
}
async function openPoint({ kind, id }: TerrainPoint): Promise<void> {
	// A group is the part of a subsystem's files that has one point.
	await selection.select(kind === "file" ? { fileId: id } : { areaId: id });
	announced.value = `Impact details shows ${place.value?.name}.`;
}

const markerOf = computed(() => {
	const { resolved } = findings;
	return ({ kind, id, fileIds, hiddenFileIds }: TerrainPoint): string | undefined => {
		const held =
			kind === "group" ? new Set([...fileIds, ...hiddenFileIds]) : filesIn(review, { kind, id });
		const on = findingsOn(review, held);
		const done = on.filter((finding) => resolved.has(finding.id)).length;
		return findingsText(on.length - done, done);
	};
});

const reviewed = computed(() => files.filter(({ fileId }) => work.marked.has(fileId)).length);
const nextFile = computed(() => {
	const { view, path } = selected;
	const fileId = nextUnreviewed(orderOf(view, review, path?.id), work.marked, undefined);
	return (
		fileId &&
		selection.linkTo("review-changes", openingOf(view, review, fileId, { pathId: path?.id }))
	);
});
</script>

<template>
	<div class="overview">
		<header class="overview-head">
			<div v-if="review.pullRequest" class="overview-intent">
				<h3>{{ review.pullRequest.title }}</h3>
				<p class="overview-opened">{{ opened }}</p>
				<p v-if="review.pullRequest.intent" class="overview-text">
					{{ review.pullRequest.intent }}
				</p>
				<p v-else class="overview-opened">The author gave no description.</p>
			</div>
			<div v-if="!isSince" class="overview-next">
				<p class="review-progress">
					<progress :value="reviewed" :max="files.length" aria-label="Reviewed files" />
					<span>{{ reviewed }} of {{ counted(files.length, "file") }} reviewed</span>
				</p>
				<p v-if="decided" class="overview-opened">{{ decided }}</p>
				<p v-else-if="decideAgain">{{ decideAgain }}</p>
				<SyncStatus v-if="decisionStanding" :standing="decisionStanding" />
				<template v-if="!readOnly">
					<RouterLink v-if="nextFile" class="action-link" :to="nextFile"
						>Review next file</RouterLink
					>
					<UiButton
						v-else-if="isWhole"
						:label="decided ? 'Update decision' : 'Finish review'"
						variant="primary"
						@click="emit('finish')"
					/>
				</template>
			</div>
		</header>
		<ul class="overview-counts">
			<li v-for="text in countTexts" :key="text">{{ text }}</li>
		</ul>
		<details class="overview-coverage">
			<summary>{{ analyzed }}</summary>
			<dl>
				<dt>Parsed</dt>
				<dd>The file's code was read, and so were its links to other files.</dd>
				<dt>Partly parsed</dt>
				<dd>Some of the file's code couldn't be read, so some of its links may be missing.</dd>
				<dt>File-only</dt>
				<dd>The file is listed and its diff is here, but none of its links were read.</dd>
				<dt>Unresolved reference</dt>
				<dd>Something a file uses that the analysis couldn't find.</dd>
			</dl>
			<h4>By project root</h4>
			<ul>
				<li v-for="{ name, line, reason } in roots" :key="name">
					<strong>{{ name }}</strong>
					<span>{{ line }}</span>
					<span v-if="reason" class="overview-reason">{{ reason }}</span>
				</li>
			</ul>
		</details>
		<div class="overview-columns">
			<ImpactMap
				v-model:view="mapView"
				:manifest="review.manifest"
				:changed-lines="changedLines"
				:selected-file-id="file?.fileId"
				:selected-area-id="selected.area?.id"
				:marker-of="markerOf"
				@select="openPoint"
				@drawn="provider.reached('map')"
			>
				<template #fallback>Impact details lists everything on it.</template>
			</ImpactMap>
			<ImpactDetails
				ref="details"
				:review="review"
				:place="place"
				:file="file"
				:names="names"
				@open="open"
			/>
		</div>
		<p class="visually-hidden" role="status">{{ announced }}</p>
	</div>
</template>

<style>
.overview {
	/* What's hidden inside stays inside, or it would make the page scroll. */
	position: relative;
	display: grid;
	gap: var(--ui--spacing--lg);
	min-inline-size: 0;
}

.overview-head {
	display: flex;
	flex-wrap: wrap;
	align-items: start;
	justify-content: space-between;
	gap: var(--ui--spacing--lg) var(--ui--spacing--xl);
}

.overview-intent {
	display: grid;
	flex: 1 1 24rem;
	gap: var(--ui--spacing--sm);
	min-inline-size: 0;
}

.overview-intent > h3 {
	font-size: 1.375rem;
}

.overview-opened {
	color: var(--ui--base--muted);
}

.overview-text {
	max-inline-size: 70ch;
	white-space: pre-line;
}

.overview-next {
	display: grid;
	justify-items: start;
	gap: var(--ui--spacing--sm);
}

.overview-counts {
	display: flex;
	flex-wrap: wrap;
	gap: var(--ui--spacing--xs) var(--ui--spacing--xl);
	margin: 0;
	padding: var(--ui--spacing--md) 0;
	border-block: 1px solid var(--ui--base--line);
	list-style: none;
}

.overview-coverage {
	margin-block-start: calc(-1 * var(--ui--spacing--sm));
	color: var(--ui--base--muted);
}

.overview-coverage > summary {
	inline-size: fit-content;
	padding-block: var(--ui--spacing--xs);
	border-radius: 0.3125rem;
	cursor: pointer;
}

.overview-coverage > dl {
	display: grid;
	grid-template-columns: max-content minmax(0, 1fr);
	gap: var(--ui--spacing--xs) var(--ui--spacing--lg);
	max-inline-size: 70ch;
	margin: var(--ui--spacing--sm) 0 var(--ui--spacing--lg);
}

.overview-coverage dt,
.overview-coverage strong,
.overview-coverage > h4 {
	color: var(--ui--base--text);
	font-size: inherit;
	font-weight: 500;
}

.overview-coverage dd {
	margin: 0;
}

.overview-coverage > ul {
	display: grid;
	gap: var(--ui--spacing--sm);
	margin: var(--ui--spacing--sm) 0 0;
	padding: 0;
	list-style: none;
}

.overview-coverage li {
	display: flex;
	flex-wrap: wrap;
	gap: 0 var(--ui--spacing--lg);
	overflow-wrap: anywhere;
}

.overview-reason {
	flex-basis: 100%;
}

@media (pointer: coarse) {
	.overview-coverage > summary {
		padding-block: var(--ui--spacing--md);
	}
}

.overview-columns {
	display: grid;
	grid-template-columns: minmax(0, 1fr) minmax(18rem, 24rem);
	align-items: start;
	gap: var(--ui--spacing--xl);
}

.overview .impact-map-stage {
	block-size: clamp(18rem, 58vh, 44rem);
}

/* The map stays in sight beside a long list. */
.overview-columns > .impact-map {
	position: sticky;
	inset-block-start: var(--ui--spacing--md);
}

@media (max-width: 56rem) {
	.overview-columns {
		grid-template-columns: minmax(0, 1fr);
	}

	.overview-columns > .impact-map {
		position: static;
	}

	/* Low enough that a finger always finds some page beside it to scroll by. */
	.overview .impact-map-stage {
		block-size: clamp(15rem, 48vh, 24rem);
	}
}
</style>
