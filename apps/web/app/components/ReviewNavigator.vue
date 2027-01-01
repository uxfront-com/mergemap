<script setup lang="ts">
import type { Pattern, ReviewMark, ReviewPath, ReviewPathStop } from "@mergemap/contracts";
import { isOnOtherRevision } from "@mergemap/review";
import { UiButton } from "@mergemap/ui";
import { computed, nextTick, useId, useTemplateRef } from "vue";

import type { Selection, View } from "../review/address";
import { noneWords } from "../review/comparisons";
import { activeBatches, incompleteFiles, previewGroup } from "../review/groups";
import { mapSelection } from "../review/map-selection";
import {
	fallbackOf,
	filterFiles,
	isFiltering,
	noFilter,
	pruneTree,
	searchTexts,
	treeOf,
} from "../review/navigator";
import type { Filter, TreeGroup } from "../review/navigator";
import { isReadOnly } from "../review/opened";
import type { Review } from "../review/provider";
import { pathOf } from "../review/selection";
import type { Selected } from "../review/selection";
import { editText, groupName } from "../review/words";
import FileLabel from "./FileLabel.vue";
import FileTree from "./FileTree.vue";
import UncoveredFiles from "./UncoveredFiles.vue";

const { review, selected, marks, marked, names } = defineProps<{
	review: Review;
	selected: Selected;
	marks: Array<ReviewMark>;
	marked: ReadonlySet<string>;
	/** Whether a group can be marked at once, and that undone. */
	marksGroups: boolean;
	/** What each file goes by. */
	names: Map<string, string>;
}>();
const emit = defineEmits<{
	/** Opens a file, or another view or list with no file. */
	select: [change: Partial<Selection>];
	group: [pattern: Pattern];
	undo: [batchId: string, patternId: string];
}>();
const filter = defineModel<Filter>("filter", { required: true });

const id = useId();
const views: Array<{ view: View; label: string }> = [
	{ view: "plan", label: "Plan" },
	{ view: "patterns", label: "Patterns" },
	{ view: "tree", label: "Tree" },
];

const changed = computed(() => new Map(review.manifest.files.map((file) => [file.fileId, file])));
const tree = computed(() => treeOf(review.manifest));
const texts = computed(() => searchTexts(review));
const kept = computed(() => filterFiles(review.manifest.files, texts.value, marked, filter.value));
/** An unchanged file has nothing to search or to mark, so it shows only with no filter on. */
const isKept = (fileId: string): boolean =>
	kept.value.has(fileId) || (!isFiltering(filter.value) && !changed.value.has(fileId));
const keptTree = computed(() => pruneTree(tree.value, (fileId) => kept.value.has(fileId)));

const findings = computed(() => {
	const counts = new Map<string, number>();
	for (const { anchors } of review.evidence) {
		for (const fileId of new Set(anchors.map((anchor) => anchor.fileId))) {
			counts.set(fileId, (counts.get(fileId) ?? 0) + 1);
		}
	}
	return counts;
});
function describe(fileId: string) {
	const file = changed.value.get(fileId);
	const path = file && pathOf(file);
	const name = names.get(fileId) ?? fileId;
	return {
		name,
		detail: path !== undefined && path !== name ? path.slice(0, path.lastIndexOf("/")) : undefined,
		isMarked: marked.has(fileId),
		findings: findings.value.get(fileId) ?? 0,
	};
}

const paths = computed(() =>
	review.paths
		.map((path) => ({
			path,
			stops: path.stops.filter(({ fileId }) => isKept(fileId)),
			done: doneOf(path.stops),
		}))
		.filter(({ stops }) => stops.length > 0 || !isFiltering(filter.value)),
);
/** The files no path has a step for, and the ones of them that a filter keeps. */
const uncovered = computed(() => fallbackOf(review));
const keptUncovered = computed(() =>
	pruneTree(uncovered.value, (fileId) => kept.value.has(fileId)),
);

const patterns = computed(() =>
	review.patterns
		.map((pattern) => ({
			...previewGroup(pattern, marked),
			matches: pattern.matches.filter(({ fileId }) => isKept(fileId)),
			exceptions: pattern.exceptions.filter(({ fileId }) => isKept(fileId)),
			incomplete: incompleteFiles(pattern, review.manifest.files).length,
			batches: activeBatches(pattern, marks),
			isOpen: selected.pattern?.id === pattern.id,
		}))
		.filter(
			({ matches, exceptions }) =>
				matches.length + exceptions.length > 0 || !isFiltering(filter.value),
		),
);

function doneOf(files: Array<{ fileId: string }>): string {
	const all = new Set(files.map(({ fileId }) => fileId));
	return `${[...all].filter((fileId) => marked.has(fileId)).length} of ${all.size}`;
}
const countOf = ({ fileIds }: TreeGroup): string => doneOf(fileIds.map((fileId) => ({ fileId })));
const filesText = (count: number): string => `${count} ${count === 1 ? "file" : "files"}`;

/** Opens a step at its line. One on another revision has none here, and the diff says so. */
function openStop({ id: pathId }: ReviewPath, { fileId, anchor }: ReviewPathStop): void {
	const file = changed.value.get(fileId);
	if (file !== undefined && isOnOtherRevision(file, anchor)) {
		emit("select", { fileId, pathId, line: undefined, anchorId: undefined });
		return;
	}
	const { target } = anchor;
	emit("select", {
		fileId,
		pathId,
		...(target.kind === "lines" && { line: { side: target.side, number: target.startLine } }),
	});
}
/** Whether a step is the open one. A file on several paths is open on the chosen one alone. */
function isOpenStop({ id: pathId }: ReviewPath, { fileId }: ReviewPathStop): boolean {
	const { file, path } = selected;
	const isElsewhere = path?.id !== pathId && path?.stops.some((stop) => stop.fileId === fileId);
	return fileId === file?.fileId && !isElsewhere;
}
/** A row and its point on the map open the same file at the same scope. */
function openRow(row: Parameters<typeof mapSelection>[1]): void {
	const opened = mapSelection(review.manifest, row, selected.file?.fileId);
	if (opened !== undefined) {
		emit("select", opened);
	}
}

const isEmpty = computed(
	() =>
		isFiltering(filter.value) &&
		{
			plan: [...paths.value, ...keptUncovered.value],
			patterns: patterns.value,
			tree: keptTree.value,
		}[selected.view].length === 0,
);
const change = (part: Partial<Filter>) => (filter.value = { ...filter.value, ...part });
const search = useTemplateRef("search");
/** Its button goes away with the filter, so the focus goes to the search. */
async function clearFilter(): Promise<void> {
	filter.value = noFilter();
	await nextTick();
	search.value?.focus();
}
</script>

<template>
	<nav class="navigator" aria-label="Review navigator">
		<div class="navigator-head">
			<div class="navigator-views" role="group" aria-label="View">
				<UiButton
					v-for="{ view, label } in views"
					:key="view"
					:label="label"
					:pressed="selected.view === view"
					variant="quiet"
					@click="emit('select', { view })"
				/>
			</div>
			<input
				ref="search"
				class="navigator-search"
				type="search"
				aria-label="Search files and behavior"
				placeholder="Search files and behavior"
				:value="filter.text"
				@input="change({ text: ($event.target as HTMLInputElement).value })"
			/>
			<div class="navigator-filters" role="group" aria-label="Filters">
				<UiButton
					class="nav-unreviewed"
					label="Unreviewed"
					:pressed="filter.unreviewed"
					@click="change({ unreviewed: !filter.unreviewed })"
				/>
				<UiButton label="Tests" :pressed="filter.tests" @click="change({ tests: !filter.tests })" />
				<p role="status">
					<template v-if="isFiltering(filter)">
						{{ kept.size }} of {{ filesText(review.manifest.files.length) }}
					</template>
				</p>
			</div>
		</div>

		<div class="navigator-list">
			<div v-if="isEmpty" class="navigator-empty">
				<p>No file matches here.</p>
				<UiButton label="Clear the search and filters" @click="clearFilter" />
			</div>

			<template v-else-if="selected.view === 'plan'">
				<section
					v-for="{ path, stops, done } in paths"
					:key="path.id"
					class="nav-section"
					:aria-labelledby="`${id}-${path.id}`"
					:aria-current="selected.path?.id === path.id ? 'true' : undefined"
				>
					<h3 :id="`${id}-${path.id}`">
						{{ path.question }}
						<small>{{ done }}<span class="visually-hidden"> reviewed</span></small>
					</h3>
					<ol>
						<li v-for="(stop, index) in stops" :key="index">
							<button
								type="button"
								class="nav-row"
								:data-file="stop.fileId"
								:aria-current="isOpenStop(path, stop) ? 'step' : undefined"
								@click="openStop(path, stop)"
							>
								<FileLabel v-bind="describe(stop.fileId)" :detail="stop.reason" />
							</button>
						</li>
					</ol>
				</section>
				<div v-if="review.paths.length + uncovered.length === 0" class="navigator-empty">
					<p>This review has no path.</p>
				</div>
				<UncoveredFiles
					v-if="keptUncovered.length > 0"
					:groups="uncovered"
					:shown="keptUncovered"
					:has-paths="review.paths.length > 0"
					:is-read-only="isReadOnly(review)"
					:open-file-id="selected.file?.fileId"
					:scope="selected.scope"
					:is-searching="isFiltering(filter)"
					:count-of="countOf"
					:describe="describe"
					@select="openRow"
				/>
			</template>

			<template v-else-if="selected.view === 'patterns'">
				<div v-if="review.patterns.length === 0" class="navigator-empty">
					<p>{{ noneWords(review).patterns }}</p>
				</div>
				<section
					v-for="group in patterns"
					:key="group.pattern.id"
					class="nav-section"
					:data-pattern="group.pattern.id"
				>
					<h3>
						<button
							type="button"
							class="nav-row"
							:aria-expanded="group.isOpen"
							@click="
								emit('select', {
									patternId: group.isOpen ? undefined : group.pattern.id,
									view: 'patterns',
								})
							"
						>
							<span class="nav-group-name">{{ groupName(group.pattern) }}</span>
							<small>
								{{ doneOf(group.pattern.matches) }}<span class="visually-hidden"> reviewed</span>
							</small>
						</button>
					</h3>
					<div v-if="group.isOpen" class="nav-group">
						<p v-if="group.pattern.transformation" class="nav-group-edit">
							{{ editText(group.pattern.transformation) }}
						</p>
						<p v-if="group.incomplete > 0">
							This group can't be marked at once, since the change of
							{{ filesText(group.incomplete) }} isn't complete.
						</p>
						<p v-else-if="group.unreviewed.length === 0">Every file of this group is reviewed.</p>
						<UiButton
							v-else-if="marksGroups"
							class="nav-group-review"
							:label="`Review as a group: ${filesText(group.unreviewed.length)}`"
							@click="emit('group', group.pattern)"
						/>
						<p v-else-if="!isReadOnly(review)">
							This group can't be marked at once yet. Mark each file in its diff.
						</p>
						<UiButton
							v-for="{ batchId, count } in marksGroups ? group.batches : []"
							:key="batchId"
							:data-batch="batchId"
							:label="`Undo ${count} ${count === 1 ? 'mark' : 'marks'}`"
							variant="quiet"
							@click="emit('undo', batchId, group.pattern.id)"
						/>
						<template v-if="group.exceptions.length > 0">
							<h4>Not in the group: {{ filesText(group.pattern.exceptions.length) }}</h4>
							<ul>
								<li v-for="{ fileId, reason } in group.exceptions" :key="fileId">
									<button
										type="button"
										class="nav-row"
										:data-file="fileId"
										:aria-current="fileId === selected.file?.fileId ? 'true' : undefined"
										@click="emit('select', { fileId })"
									>
										<FileLabel v-bind="describe(fileId)" :detail="reason" />
									</button>
								</li>
							</ul>
						</template>
						<!-- Closed, so Tab doesn't stop at each of a hundred files on its way to the diff. -->
						<details
							:open="
								isFiltering(filter) ||
								group.matches.some(({ fileId }) => fileId === selected.file?.fileId)
							"
						>
							<summary>
								In the group: {{ filesText(group.pattern.matches.length) }}
								<template v-if="isFiltering(filter)">, {{ group.matches.length }} shown</template>
							</summary>
							<ul>
								<li v-for="{ fileId, occurrences } in group.matches" :key="fileId">
									<button
										type="button"
										class="nav-row"
										:data-file="fileId"
										:aria-current="fileId === selected.file?.fileId ? 'true' : undefined"
										@click="emit('select', { fileId })"
									>
										<FileLabel
											v-bind="describe(fileId)"
											:detail="occurrences === 1 ? '1 place' : `${occurrences} places`"
										/>
									</button>
								</li>
							</ul>
						</details>
					</div>
				</section>
			</template>

			<FileTree
				v-else
				label="Changed files"
				pages-name="Tree"
				:tree="keptTree"
				:open-file-id="selected.file?.fileId"
				:scope="selected.scope"
				:is-searching="isFiltering(filter)"
				:count-of="countOf"
				:describe="describe"
				@select="openRow"
			/>
		</div>
	</nav>
</template>

<style>
.navigator {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	grid-template-rows: auto minmax(0, 1fr);
	min-block-size: 0;
	min-inline-size: 0;
	border-inline-end: 1px solid var(--ui--base--line);
}

.navigator-head {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--sm) var(--ui--spacing--md);
	border-block-end: 1px solid var(--ui--base--line);
}

.navigator-views,
.navigator-filters {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: var(--ui--spacing--xs);
}

.navigator-filters > p {
	margin-inline-start: auto;
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.navigator-search {
	inline-size: 100%;
	min-block-size: 2.25rem;
	padding: 0 var(--ui--spacing--md);
	border: 1px solid var(--ui--base--edge);
	border-radius: var(--ui--base--radius);
	background: var(--ui--base--page);
	color: var(--ui--base--text);
	font: inherit;
}

.navigator-search::placeholder {
	color: var(--ui--base--muted);
	opacity: 1;
}

.navigator-list {
	/* What's hidden inside stays inside, or it would make the page scroll. */
	position: relative;
	min-block-size: 0;
	padding: var(--ui--spacing--sm);
	overflow-y: auto;
}

.navigator-empty {
	display: grid;
	justify-items: start;
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--sm);
	color: var(--ui--base--muted);
}

.nav-section + .nav-section {
	margin-block-start: var(--ui--spacing--lg);
}

.nav-section > h3 {
	padding: var(--ui--spacing--sm);
}

.nav-section[aria-current] > h3 {
	color: var(--ui--focus--ring);
}

.nav-section > h3:has(> button) {
	padding: 0;
}

.nav-section h3 small {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
	font-weight: 400;
	white-space: nowrap;
}

.nav-section :is(ol, ul) {
	margin: 0;
	padding: 0;
	list-style: none;
}

.nav-group {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--sm);
}

.nav-group > p,
.nav-group > h4 {
	margin: 0;
	font-size: var(--ui--typography--small);
}

.nav-group-name {
	flex: 1;
	min-inline-size: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.nav-group-edit {
	overflow-wrap: anywhere;
	white-space: pre-wrap;
}

.nav-group summary {
	padding-block: var(--ui--spacing--xs);
	border-radius: 0.3125rem;
	cursor: pointer;
}

.nav-row {
	display: flex;
	align-items: center;
	gap: var(--ui--spacing--sm);
	inline-size: 100%;
	min-block-size: 2rem;
	padding: var(--ui--spacing--xs) var(--ui--spacing--sm);
	border: 0;
	border-radius: 0.3125rem;
	background: none;
	color: var(--ui--base--text);
	font: inherit;
	line-height: 1.25;
	text-align: start;
	cursor: pointer;
}

.nav-row:hover {
	background: var(--ui--base--panel);
}

.nav-row[aria-current] {
	background: var(--ui--base--raised);
	box-shadow: inset 2px 0 0 var(--ui--focus--ring);
}

/* The page scrolls here, and the list with it. */
@media (max-width: 56rem) {
	.navigator-list {
		overflow-y: visible;
	}
}

@media (pointer: coarse) {
	.nav-row,
	.navigator-search {
		min-block-size: 2.75rem;
	}

	/* iOS zooms into a field with smaller text. */
	.navigator-search {
		font-size: 1rem;
	}

	.nav-group summary {
		padding-block: var(--ui--spacing--md);
	}
}
</style>
