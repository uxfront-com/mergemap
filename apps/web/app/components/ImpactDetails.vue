<script setup lang="ts">
import { ArrowLeft, ArrowUpRight, Flag } from "@lucide/vue";
import { computed, useId, useTemplateRef } from "vue";
import { RouterLink } from "vue-router";

import type { Selection } from "../review/address";
import { noneWords } from "../review/comparisons";
import { dependenciesNote, fileCoverage, unanalyzed } from "../review/coverage";
import { filesIn, findingsOn, impactOf, sharedFiles } from "../review/impact";
import type { Place } from "../review/impact";
import { isReadOnly } from "../review/opened";
import type { Review } from "../review/provider";
import { findArea } from "../review/selection";
import type { SelectedFile } from "../review/selection";
import { counted, findingsText, kindWords } from "../review/words";
import { useFindingsStore } from "../stores/findings";
import { useSelectionStore } from "../stores/selection";
import BehaviorText from "./BehaviorText.vue";

const { review, place, file, names } = defineProps<{
	review: Review;
	/** What's described. With nothing, the systems are listed. */
	place?: Place;
	/** The described file, when the place is one. */
	file?: SelectedFile;
	/** What each file goes by. */
	names: Map<string, string>;
}>();
const emit = defineEmits<{ open: [change: Partial<Selection>] }>();

const id = useId();
const findings = useFindingsStore();
const selection = useSelectionStore();
const heading = useTemplateRef<HTMLElement>("heading");
defineExpose({ focus: () => heading.value?.focus() });

const impact = computed(() => place && impactOf(review, place));

const dependencies = computed(() => {
	if (place === undefined || impact.value === undefined) {
		return undefined;
	}
	const { dependencies: listed, internal, unresolved } = impact.value;
	const shown = listed.length + internal + unresolved;
	return dependenciesNote(review.manifest, filesIn(review, place), shown);
});
const unanalyzedNote = computed(() => unanalyzed(review.manifest).get(file?.fileId ?? ""));

const coverage = computed(() => file && fileCoverage(review.manifest, file.fileId));

/** One system, subsystem or file to go to. */
interface Row {
	key: string;
	name: string;
	detail?: string;
	marker?: string;
	change: Partial<Selection>;
}
function markerOn(fileIds: ReadonlySet<string>): string | undefined {
	const on = findingsOn(review, fileIds);
	const resolved = on.filter((finding) => findings.resolved.has(finding.id)).length;
	return findingsText(on.length - resolved, resolved);
}
const rowOf = (area: Place): Row => {
	const held = filesIn(review, area);
	const changed = review.manifest.files.filter(({ fileId }) => held.has(fileId)).length;
	return {
		key: area.id,
		name: area.name,
		detail: changed === 0 ? "no changed files" : counted(changed, "file"),
		marker: markerOn(held),
		change: { areaId: area.id },
	};
};
const fileRow = (fileId: string): Row => ({
	key: fileId,
	name: names.get(fileId) ?? fileId,
	marker: markerOn(new Set([fileId])),
	change: { fileId },
});

/** The lists of places to go to, each with its title. */
const lists = computed(() =>
	impact.value === undefined
		? [
				{
					title: "Systems",
					rows: review.manifest.systems.map(({ id: areaId, name }) =>
						rowOf({ kind: "system", id: areaId, name }),
					),
				},
				{ title: "Files with no single owner", rows: sharedFiles(review).map(fileRow) },
			]
		: [{ title: "Subsystems", rows: impact.value.subsystems.map(rowOf) }],
);
const files = computed(() =>
	place?.kind === "file" ? [] : (impact.value?.fileIds ?? []).map(fileRow),
);

/** What's around the place, and the way back up to it. */
const parent = computed<{ name: string; change: Partial<Selection> }>(() => {
	const [ownerId, ...others] = file?.ownerIds ?? [];
	const systemId = review.manifest.subsystems.find((area) => area.id === place?.id)?.systemId;
	const areaId = file === undefined ? systemId : others.length === 0 ? ownerId : undefined;
	const area = areaId === undefined ? undefined : findArea(review.manifest, areaId);
	return area === undefined
		? { name: "All systems", change: { areaId: undefined, fileId: undefined } }
		: { name: area.name, change: { areaId: area.id } };
});
const kindText = computed(() => {
	if (place === undefined || place.kind === "system") {
		return "System";
	}
	const owner = "areaId" in parent.value.change && parent.value.change.areaId !== undefined;
	return place.kind === "subsystem"
		? `Subsystem of ${parent.value.name}`
		: owner
			? `File in ${parent.value.name}`
			: "File with no single owner";
});
const isChanged = computed(() =>
	review.manifest.files.some(({ fileId }) => fileId === file?.fileId),
);
const placeChange = ({ kind, id: placeId }: Place): Partial<Selection> =>
	kind === "file" ? { fileId: placeId } : { areaId: placeId };
</script>

<template>
	<section class="impact-details" :aria-labelledby="`${id}-title`">
		<h3
			v-if="place === undefined"
			:id="`${id}-title`"
			ref="heading"
			tabindex="-1"
			class="impact-title"
		>
			Impact details
		</h3>
		<template v-else>
			<h3 :id="`${id}-title`" class="impact-title">Impact details</h3>
			<button type="button" class="impact-up" @click="emit('open', parent.change)">
				<ArrowLeft :size="16" aria-hidden="true" />
				{{ parent.name }}
			</button>
			<header>
				<h4 ref="heading" tabindex="-1" class="impact-place">{{ place.name }}</h4>
				<p class="impact-kind">{{ kindText }}</p>
				<p v-if="file" class="impact-kind impact-path">{{ file.path }}</p>
				<p v-if="coverage" class="impact-kind">{{ coverage }}</p>
				<p v-if="unanalyzedNote" class="impact-kind">{{ unanalyzedNote }}</p>
				<RouterLink
					v-if="file"
					class="line-link"
					:to="selection.linkTo('review-changes', { fileId: file.fileId })"
				>
					{{ isChanged && !isReadOnly(review) ? "Review this file" : "Open this file" }}
					<ArrowUpRight :size="14" aria-hidden="true" />
				</RouterLink>
			</header>
		</template>

		<template v-for="{ title, rows } in lists" :key="title">
			<div v-if="rows.length > 0" class="impact-section">
				<component :is="place ? 'h5' : 'h4'" class="impact-heading">{{ title }}</component>
				<ul class="impact-rows">
					<li v-for="row in rows" :key="row.key">
						<button type="button" @click="emit('open', row.change)">
							<span>{{ row.name }}</span>
							{{ " " }}
							<small v-if="row.detail">{{ row.detail }}</small>
							<small v-if="row.marker" class="finding-marker">
								<Flag :size="12" aria-hidden="true" />
								{{ row.marker }}
							</small>
						</button>
					</li>
				</ul>
			</div>
		</template>

		<template v-if="impact">
			<div class="impact-section">
				<h5 class="impact-heading">Behavior</h5>
				<p v-if="impact.behavior.length === 0" class="impact-none">
					{{ noneWords(review).behavior }}
				</p>
				<div v-for="document in impact.behavior" :key="`${document.kind} ${document.id}`">
					<p v-if="document.id !== place?.id" class="impact-entity">
						{{ document.name }}
						<span v-if="document.isNew" class="badge">New</span>
					</p>
					<div v-for="section in document.sections" :key="section.id" class="impact-text">
						<BehaviorText :section="section" />
					</div>
				</div>
			</div>
			<div class="impact-section">
				<h5 class="impact-heading">Findings</h5>
				<p v-if="impact.findings.length === 0" class="impact-none">
					{{ noneWords(review).findings }}
				</p>
				<ul v-else class="impact-findings">
					<li v-for="finding in impact.findings" :key="finding.id">
						<p class="impact-kind">
							{{ kindWords[finding.kind] }},
							{{ findings.resolved.has(finding.id) ? "resolved" : "open" }}
						</p>
						<RouterLink
							class="line-link"
							:to="selection.linkTo('findings', { anchorId: finding.id, fileId: undefined })"
						>
							{{ finding.summary }}
						</RouterLink>
					</li>
				</ul>
			</div>
			<div class="impact-section">
				<h5 class="impact-heading">Dependencies</h5>
				<ul v-if="impact.dependencies.length > 0" class="impact-dependencies">
					<li v-for="item in impact.dependencies" :key="`${item.direction} ${item.other.id}`">
						<p>
							{{ item.direction === "uses" ? "Uses" : "Used by" }}
							{{ " "
							}}<button
								type="button"
								class="text-button"
								@click="emit('open', placeChange(item.other))"
							>
								{{ item.other.name }}
							</button>
						</p>
						<ul>
							<li v-for="connection in item.connections" :key="connection.id">
								{{ connection.sentence }}
							</li>
						</ul>
					</li>
				</ul>
				<p v-if="impact.internal > 0" class="impact-none">
					{{ counted(impact.internal, "connection") }}
					{{ impact.internal === 1 ? "stays" : "stay" }} inside {{ place?.name }}.
				</p>
				<p v-if="impact.unresolved > 0" class="impact-none">
					{{ counted(impact.unresolved, "connection") }}
					{{ impact.unresolved === 1 ? "leads" : "lead" }} to something that wasn't found.
				</p>
				<p v-if="dependencies" class="impact-none">{{ dependencies }}</p>
			</div>
			<div v-if="place?.kind !== 'file'" class="impact-section">
				<h5 class="impact-heading">Changed files</h5>
				<p v-if="files.length === 0" class="impact-none">No changed files</p>
				<ul v-else class="impact-rows">
					<li v-for="row in files" :key="row.key">
						<button type="button" @click="emit('open', row.change)">
							<span>{{ row.name }}</span>
							{{ " " }}
							<small v-if="row.marker" class="finding-marker">
								<Flag :size="12" aria-hidden="true" />
								{{ row.marker }}
							</small>
						</button>
					</li>
				</ul>
			</div>
		</template>
	</section>
</template>

<style>
.impact-details {
	display: grid;
	align-content: start;
	gap: var(--ui--spacing--lg);
	min-inline-size: 0;
}

.impact-title {
	/* As high as the map's own header beside it. */
	display: flex;
	align-items: center;
	min-block-size: 2.25rem;
}

.impact-place,
.impact-heading,
.impact-details ul {
	margin: 0;
}

.impact-place {
	font-size: var(--ui--typography--title);
	font-weight: 650;
	line-height: 1.25;
}

.impact-heading {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
	font-weight: 500;
	line-height: 1.25;
}

.impact-details ul {
	padding: 0;
	list-style: none;
}

.impact-up {
	display: inline-flex;
	align-items: center;
	justify-self: start;
	gap: var(--ui--spacing--sm);
	min-block-size: 2rem;
	margin-block-start: calc(-1 * var(--ui--spacing--md));
	padding: 0;
	border: 0;
	background: none;
	color: var(--ui--focus--ring);
	font: inherit;
	cursor: pointer;
}

.impact-up:hover {
	text-decoration: underline;
}

.impact-kind,
.impact-none {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.impact-section {
	display: grid;
	gap: var(--ui--spacing--sm);
}

.impact-rows > li + li {
	border-block-start: 1px solid var(--ui--base--line);
}

.impact-rows button {
	display: flex;
	flex-wrap: wrap;
	align-items: baseline;
	gap: 0 var(--ui--spacing--md);
	inline-size: 100%;
	min-block-size: 2.25rem;
	padding: var(--ui--spacing--sm) 0;
	border: 0;
	background: none;
	color: inherit;
	font: inherit;
	text-align: start;
	cursor: pointer;
}

.impact-rows button:hover > span:first-child {
	text-decoration: underline;
}

.impact-rows small {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.impact-rows .finding-marker {
	display: inline-flex;
	align-items: center;
	gap: 0.25rem;
	margin-inline-start: auto;
	color: var(--ui--severity--warning);
}

.impact-entity {
	margin-block-end: var(--ui--spacing--xs);
	font-weight: 500;
}

.impact-text + .impact-text,
.impact-section > div + div {
	margin-block-start: var(--ui--spacing--sm);
}

.impact-findings,
.impact-dependencies {
	display: grid;
	gap: var(--ui--spacing--md);
}

.impact-dependencies .text-button {
	min-block-size: 1.5rem;
	font-size: inherit;
}

.impact-dependencies > li > ul {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

@media (pointer: coarse) {
	.impact-up,
	.impact-rows button,
	.impact-dependencies .text-button {
		min-block-size: 2.75rem;
	}
}
</style>
