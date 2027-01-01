<script setup lang="ts">
import type { Pattern, ReviewMark } from "@mergemap/contracts";
import { UiButton } from "@mergemap/ui";
import { computed } from "vue";

import type { Selection } from "../review/address";
import { canMarkGroups, noneWords } from "../review/comparisons";
import { groupNames } from "../review/group-names";
import { batchesOf, previewGroup, totalsOf } from "../review/groups";
import { isReadOnly } from "../review/opened";
import type { Review } from "../review/provider";
import type { Selected } from "../review/selection";
import { counted, editText, totalsText } from "../review/words";
import { useSyncStore } from "../stores/sync";
import FileLabel from "./FileLabel.vue";
import GroupFailure from "./GroupFailure.vue";
import SyncStatus from "./SyncStatus.vue";

/** Every group of a review that the search and the filters leave, and one of them open. */
const { review, groups, selected, marks, marked, marksGroups, isKept } = defineProps<{
	review: Review;
	groups: Array<Pattern>;
	selected: Selected;
	marks: Array<ReviewMark>;
	marked: ReadonlySet<string>;
	/** Whether the marks of a group are taken where the review is kept. */
	marksGroups: boolean;
	/** Whether a search or a filter is on. */
	isSearching: boolean;
	/** Whether the search and the filters leave a file. */
	isKept: (fileId: string) => boolean;
	/** What a row says of a file. */
	describe: (
		fileId: string,
	) => Omit<InstanceType<typeof FileLabel>["$props"], "detail"> & { detail?: string };
}>();
const emit = defineEmits<{
	select: [change: Partial<Selection>];
	/** Shows what marking the group would do. */
	group: [pattern: Pattern];
	undo: [batchId: string, patternId: string];
	/** Goes to the open group in the reader, where that takes the navigator's place. */
	read: [];
	/** Opens a group that couldn't be marked as it is now. It may not be listed any more. */
	reopen: [itemId: string, pattern?: Pattern];
}>();
const sync = useSyncStore();

/** All of them are named together, whatever a filter shows. */
const names = computed(() => groupNames(review.patterns));
const canUndo = computed(() => marksGroups && !isReadOnly(review));

const rows = computed(() =>
	groups.map((pattern) => {
		const { reviewed, unreviewed } = previewGroup(pattern, marked);
		return {
			pattern,
			name: names.value.get(pattern.id),
			totals: totalsText(totalsOf(pattern)),
			reviewed: `${reviewed.length} of ${reviewed.length + unreviewed.length}`,
			left: unreviewed.length,
			marking: canMarkGroups(review, pattern, { marksGroups }),
			batches: batchesOf(pattern, marks).map((batch) => ({
				...batch,
				standing: sync.ofBatch(batch.batchId, batch.count > 0),
			})),
			failures: sync.failuresOf(pattern),
			matches: pattern.matches.filter(({ fileId }) => isKept(fileId)),
			exceptions: pattern.exceptions.filter(({ fileId }) => isKept(fileId)),
			isOpen: selected.pattern?.id === pattern.id,
		};
	}),
);
/** What failed on a group that isn't here any more, at least not as it was. */
const lostFailures = computed(() => {
	const shown = new Set(review.patterns.flatMap((pattern) => sync.failuresOf(pattern)));
	return sync.unmarkedGroups.filter((item) => !shown.has(item));
});

/** Opens a group in the reader, in place of the open file, or closes the one that's open. */
function toggle(pattern: Pattern, isOpen: boolean): void {
	emit(
		"select",
		isOpen
			? { view: "patterns", patternId: undefined }
			: {
					view: "patterns",
					patternId: pattern.id,
					fileId: undefined,
					line: undefined,
					anchorId: undefined,
				},
	);
}
</script>

<template>
	<GroupFailure
		v-for="item in lostFailures"
		:key="item.id"
		role="alert"
		:item="item"
		@reopen="emit('reopen', item.id)"
	/>
	<div v-if="review.patterns.length === 0" class="navigator-empty">
		<p>{{ noneWords(review).patterns }}</p>
	</div>
	<section
		v-for="row in rows"
		:key="row.pattern.id"
		class="nav-section"
		:data-pattern="row.pattern.id"
	>
		<h3>
			<button
				type="button"
				class="nav-row"
				:aria-expanded="row.isOpen"
				@click="toggle(row.pattern, row.isOpen)"
			>
				<span class="nav-group-text">
					<span class="nav-group-name">{{ row.name }}</span>
					<small>{{ row.totals }}</small>
				</span>
				<small>{{ row.reviewed }}<span class="visually-hidden"> reviewed</span></small>
			</button>
		</h3>
		<GroupFailure
			v-for="item in row.failures"
			:key="item.id"
			role="alert"
			:item="item"
			@reopen="emit('reopen', item.id, row.pattern)"
		/>
		<div v-if="row.isOpen" class="nav-group">
			<p v-if="row.pattern.transformation" class="nav-group-edit">
				{{ editText(row.pattern.transformation) }}
			</p>
			<UiButton class="nav-group-read" label="Read this change" @click="emit('read')" />
			<p v-if="row.left === 0">Every file of this group is reviewed.</p>
			<p v-else-if="!row.marking.isPossible">{{ row.marking.reason }}</p>
			<UiButton
				v-else
				class="nav-group-review"
				:label="`Review as a group: ${counted(row.left, 'file')}`"
				@click="emit('group', row.pattern)"
			/>
			<template v-for="{ batchId, count, standing } in row.batches" :key="batchId">
				<UiButton
					v-if="canUndo && count > 0"
					:data-batch="batchId"
					:label="`Undo ${counted(count, 'mark')}`"
					variant="quiet"
					@click="emit('undo', batchId, row.pattern.id)"
				/>
				<SyncStatus v-if="standing" :standing="standing" />
			</template>
			<template v-if="row.exceptions.length > 0">
				<h4>Not in the group: {{ counted(row.pattern.exceptions.length, "file") }}</h4>
				<ul>
					<li v-for="{ fileId, reason } in row.exceptions" :key="fileId">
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
				:open="isSearching || row.matches.some(({ fileId }) => fileId === selected.file?.fileId)"
			>
				<summary>
					In the group: {{ counted(row.pattern.matches.length, "file") }}
					<template v-if="isSearching">, {{ row.matches.length }} shown</template>
				</summary>
				<ul>
					<li v-for="{ fileId, occurrences } in row.matches" :key="fileId">
						<button
							type="button"
							class="nav-row"
							:data-file="fileId"
							:aria-current="fileId === selected.file?.fileId ? 'true' : undefined"
							@click="emit('select', { fileId })"
						>
							<FileLabel v-bind="describe(fileId)" :detail="counted(occurrences, 'place')" />
						</button>
					</li>
				</ul>
			</details>
		</div>
	</section>
</template>

<style>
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

.nav-group-text {
	display: grid;
	flex: 1;
	min-inline-size: 0;
}

.nav-group-name,
.nav-group-edit {
	overflow-wrap: anywhere;
}

.nav-group-edit {
	white-space: pre-wrap;
}

.nav-group summary {
	padding-block: var(--ui--spacing--xs);
	border-radius: 0.3125rem;
	cursor: pointer;
}

.navigator-list > .group-failure,
.nav-section > .group-failure {
	margin: var(--ui--spacing--sm);
}

/* A wide page shows the group beside the list. */
.nav-group > .nav-group-read {
	display: none;
}

@media (max-width: 56rem) {
	.nav-group > .nav-group-read {
		display: inline-flex;
	}
}

@media (pointer: coarse) {
	.nav-group summary {
		padding-block: var(--ui--spacing--md);
	}
}
</style>
