<script setup lang="ts">
import { ArrowUpRight, CircleCheck, Flag } from "@lucide/vue";
import type { Evidence } from "@mergemap/contracts";
import { UiButton, UiField } from "@mergemap/ui";
import { computed, nextTick, useTemplateRef } from "vue";
import { RouterLink } from "vue-router";

import { commitText, foundText, recheckedText, resolvedText } from "../review/earlier";
import { fileNames, reviewNames } from "../review/map-text";
import { isReadOnly } from "../review/opened";
import { citedPlaces } from "../review/places";
import type { Review } from "../review/provider";
import { counted, kindWords, timeText } from "../review/words";
import { useEarlierStore } from "../stores/earlier";
import { useFindingsStore } from "../stores/findings";
import { useSelectionStore } from "../stores/selection";
import { useSyncStore } from "../stores/sync";
import SyncStatus from "./SyncStatus.vue";
import type { FindingFilter } from "./tabs";

const { review, chosenId } = defineProps<{
	review: Review;
	/** The record the address names, which may be no finding. */
	chosenId?: string;
}>();
const filter = defineModel<FindingFilter>("filter", { required: true });

const findings = useFindingsStore();
const earlier = useEarlierStore();
const selection = useSelectionStore();
const sync = useSyncStore();

const names = computed(() => reviewNames(review));
const statusOf = (id: string): FindingFilter["status"] =>
	findings.resolved.has(id) ? "resolved" : "open";
const statusWords = { open: "Open", resolved: "Resolved" };

const kindOptions = [
	{ value: "", label: "All kinds" },
	...Object.entries(kindWords).map(([value, label]) => ({ value, label })),
];
const statusOptions = [
	{ value: "", label: "Any status" },
	...Object.entries(statusWords).map(([value, label]) => ({ value, label })),
];

/** What was true of a finding before the review moved on, in sentences. */
function beforeOf(id: string): Array<string> {
	const on = earlier.resolvedOn(id);
	const recheck = earlier.recheckOf(id);
	return [...(on ? [resolvedText(on)] : []), ...(recheck ? [recheckedText(recheck)] : [])];
}
const items = computed(() =>
	review.evidence.map((evidence) => {
		const status = statusOf(evidence.id);
		return {
			evidence,
			status,
			places: citedPlaces(evidence, names.value, review.full),
			before: beforeOf(evidence.id),
		};
	}),
);
/** The ones that this comparison doesn't have. Each is read where it was found. */
const earlierItems = computed(() =>
	earlier.findings.map((finding) => {
		const { evidence, files, on, isResolved: wasResolved } = finding;
		const recheck = earlier.recheckOf(evidence.id);
		const status: FindingFilter["status"] = wasResolved && !recheck ? "resolved" : "open";
		return {
			evidence,
			status,
			places: citedPlaces(evidence, fileNames(files), files),
			found: foundText(finding),
			recheck: recheck && recheckedText(recheck),
			link: {
				label: `Open it on ${commitText(on)}`,
				to: selection.linkTo("findings", {
					comparisonId: on.comparisonId,
					anchorId: evidence.id,
				}),
			},
		};
	}),
);
const isShown = ({ evidence, status }: { evidence: Evidence; status: FindingFilter["status"] }) =>
	["", evidence.kind].includes(filter.value.kind) && ["", status].includes(filter.value.status);
const shown = computed(() => items.value.filter(isShown));
const shownEarlier = computed(() => earlierItems.value.filter(isShown));
const totals = computed(() => ({
	shown: shown.value.length + shownEarlier.value.length,
	all: items.value.length + earlierItems.value.length,
}));
const chosen = computed(() => items.value.find(({ evidence }) => evidence.id === chosenId));
const isResolved = computed(() => chosen.value?.status === "resolved");
const standing = computed(() =>
	chosenId === undefined ? undefined : sync.ofFinding(chosenId, isResolved.value),
);
const checks = computed(() =>
	(review.checks ?? []).filter(({ evidenceIds }) => evidenceIds.includes(chosenId ?? "")),
);

const list = useTemplateRef("list");
const heading = useTemplateRef("heading");
/** Chooses a finding. On a narrow page its detail is below the list, so the focus goes there. */
async function choose(anchorId: string): Promise<void> {
	await selection.select({ anchorId, fileId: undefined });
	await nextTick();
	const [above, below] = [list.value, heading.value].map((part) => part?.getBoundingClientRect());
	if (above && below && below.top >= above.bottom) {
		heading.value?.focus();
		// Firefox leaves a heading where it is when only the page's header covers it.
		heading.value?.scrollIntoView({ block: "nearest", behavior: "instant" });
	}
}
</script>

<template>
	<p v-if="items.length === 0">
		{{
			earlierItems.length === 0
				? "This review has no findings."
				: "The latest comparison has no findings."
		}}
	</p>
	<div v-if="totals.all > 0" class="findings">
		<div class="findings-list">
			<div class="findings-filter">
				<UiField
					id="finding-kind"
					v-model="filter.kind"
					control="select"
					label="Kind"
					:options="kindOptions"
				/>
				<UiField
					id="finding-status"
					v-model="filter.status"
					control="select"
					label="Status"
					:options="statusOptions"
				/>
			</div>
			<p class="findings-count" role="status">
				{{
					totals.shown === 0
						? "No finding has this kind and status."
						: `${totals.shown} of ${counted(totals.all, "finding")}`
				}}
			</p>
			<ul v-show="shown.length > 0" ref="list" class="rows" aria-label="Findings">
				<li v-for="{ evidence, status, places, before } in shown" :key="evidence.id">
					<button
						type="button"
						class="finding-row"
						:aria-current="evidence.id === chosenId ? 'true' : undefined"
						@click="choose(evidence.id)"
					>
						<span class="finding-tags">
							<span>{{ kindWords[evidence.kind] }}</span>
							<span class="finding-status" :data-status="status">
								<component :is="status === 'open' ? Flag : CircleCheck" :size="14" />
								{{ statusWords[status || "open"] }}
							</span>
						</span>
						<span>{{ evidence.summary }}</span>
						<small>{{ places.map(({ label }) => label).join("; ") }}</small>
						<span v-for="text in before" :key="text" class="finding-before">{{ text }}</span>
					</button>
				</li>
			</ul>
			<section v-if="shownEarlier.length > 0" aria-labelledby="earlier-findings">
				<h3 id="earlier-findings">From earlier commits</h3>
				<ul class="rows">
					<li
						v-for="{ evidence, status, places, found, recheck, link } in shownEarlier"
						:key="evidence.id"
						class="earlier-finding"
					>
						<p class="finding-tags">
							<span>{{ kindWords[evidence.kind] }}</span>
							<span class="finding-status" :data-status="status">
								<component :is="status === 'open' ? Flag : CircleCheck" :size="14" />
								{{ statusWords[status || "open"] }}
							</span>
						</p>
						<p>{{ evidence.summary }}</p>
						<p class="row-meta">{{ places.map(({ label }) => label).join("; ") }}</p>
						<p>{{ found }}</p>
						<p v-if="recheck" class="finding-before">{{ recheck }}</p>
						<RouterLink class="line-link" :to="link.to">{{ link.label }}</RouterLink>
					</li>
				</ul>
			</section>
		</div>
		<section v-if="items.length > 0" class="finding-detail" aria-label="Finding">
			<p v-if="chosen === undefined" class="findings-count">
				Choose a finding to see its evidence.
			</p>
			<template v-else>
				<h3 ref="heading" tabindex="-1">{{ chosen.evidence.summary }}</h3>
				<p v-for="text in chosen.before" :key="text" class="finding-before">{{ text }}</p>
				<dl class="facts">
					<dt>Kind</dt>
					<dd>{{ kindWords[chosen.evidence.kind] }}</dd>
					<dt>Status</dt>
					<dd>{{ isResolved ? "Resolved" : "Open" }}</dd>
					<dt>Source</dt>
					<dd>{{ chosen.evidence.source }}</dd>
					<dt>Recorded</dt>
					<dd>
						<time :datetime="chosen.evidence.recordedAt">{{
							timeText(chosen.evidence.recordedAt)
						}}</time>
					</dd>
					<template v-if="chosen.places.length > 0">
						<dt>Evidence</dt>
						<dd class="fact-links">
							<RouterLink
								v-for="place in chosen.places"
								:key="place.label"
								class="line-link"
								:to="selection.linkTo('review-changes', place.change)"
							>
								{{ place.label }}
								<ArrowUpRight :size="14" aria-hidden="true" />
							</RouterLink>
						</dd>
					</template>
					<template v-if="checks.length > 0">
						<dt>From</dt>
						<dd class="fact-links">
							<RouterLink
								v-for="check in checks"
								:key="check.id"
								class="line-link"
								:to="selection.linkTo('checks')"
							>
								{{ check.name }}
							</RouterLink>
						</dd>
					</template>
				</dl>
				<!-- One button for both, so the focus stays on it. -->
				<div class="finding-actions">
					<UiButton
						v-if="findings.canResolve && !isReadOnly(review)"
						:label="isResolved ? 'Reopen finding' : 'Resolve finding'"
						:variant="isResolved ? 'secondary' : 'primary'"
						@click="findings.setResolved(chosen.evidence.id, !isResolved)"
					/>
					<SyncStatus v-if="standing" :standing="standing" />
				</div>
			</template>
		</section>
	</div>
</template>

<style>
.findings {
	display: grid;
	grid-template-columns: minmax(18rem, 28rem) minmax(0, 1fr);
	align-items: start;
	gap: var(--ui--spacing--xl);
}

.findings-list,
.finding-detail {
	display: grid;
	gap: var(--ui--spacing--md);
	min-inline-size: 0;
}

.findings-filter {
	display: grid;
	grid-template-columns: repeat(2, minmax(0, 1fr));
	gap: var(--ui--spacing--md);
}

.findings-count {
	color: var(--ui--base--muted);
}

.finding-row {
	display: grid;
	gap: var(--ui--spacing--xs);
	inline-size: 100%;
	padding: var(--ui--spacing--md);
	border: 0;
	background: none;
	color: inherit;
	font: inherit;
	text-align: start;
	cursor: pointer;
}

.finding-row:hover {
	background: var(--ui--base--panel);
}

.finding-row[aria-current] {
	background: var(--ui--base--raised);
	box-shadow: inset 2px 0 var(--ui--focus--ring);
}

.finding-row > small {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.findings-list > section {
	display: grid;
	gap: var(--ui--spacing--sm);
}

.earlier-finding {
	display: grid;
	justify-items: start;
	gap: var(--ui--spacing--xs);
	padding: var(--ui--spacing--md);
}

.earlier-finding > .finding-tags {
	justify-self: stretch;
}

.finding-before {
	color: var(--ui--severity--warning);
}

.finding-tags {
	display: flex;
	justify-content: space-between;
	font-weight: 650;
}

.finding-status {
	display: inline-flex;
	align-items: center;
	gap: 0.25rem;
	color: var(--ui--base--muted);
	font-weight: 500;
}

.finding-status[data-status="open"] {
	color: var(--ui--severity--warning);
}

.finding-detail {
	position: sticky;
	inset-block-start: var(--ui--spacing--lg);
	justify-items: start;
}

.finding-actions {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--ui--spacing--sm) var(--ui--spacing--md);
}

.finding-detail > h3 {
	max-inline-size: 60ch;
	font-size: var(--ui--typography--title);
	scroll-margin-block-start: calc(var(--header-cover, 0px) + var(--ui--spacing--lg));
}

@media (max-width: 56rem) {
	.findings {
		grid-template-columns: minmax(0, 1fr);
	}

	.finding-detail {
		position: static;
	}
}
</style>
