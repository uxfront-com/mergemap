<script lang="ts">
/** What a row says of a file. */
export interface FileRow {
	name: string;
	detail?: string;
	isMarked: boolean;
	findings: number;
}
/** What a chosen row opens: a file, or its owner with every file of it that shows. */
export interface RowTarget {
	kind: "system" | "subsystem" | "file";
	fileIds: Array<string>;
}
</script>

<script setup lang="ts">
import { ChevronDown, ChevronRight } from "@lucide/vue";
import { computed, onMounted, ref, useTemplateRef, watch } from "vue";

import type { Scope } from "../review/address";
import { treeRows } from "../review/navigator";
import type { TreeGroup, TreeRow } from "../review/navigator";
import { rowAfterKey } from "../review/row-window";
import FileLabel from "./FileLabel.vue";
import ListPages from "./ListPages.vue";
import { useMeasuredHeight } from "./measured-height";
import { useWindowedRows } from "./windowed-rows";

const { tree, openFileId, scope, isSearching, describe, countOf } = defineProps<{
	/** What the list goes by. */
	label: string;
	/** What its pages go by, after “Pages of”. */
	pagesName: string;
	/** The groups that show, with only the files a filter keeps. */
	tree: Array<TreeGroup>;
	openFileId?: string;
	scope: Scope;
	/** While a filter is on, every group is open, so each match shows with its parents. */
	isSearching: boolean;
	/** How many files of a group are reviewed, like “2 of 5”. */
	countOf: (group: TreeGroup) => string;
	describe: (fileId: string) => FileRow;
}>();
const emit = defineEmits<{ select: [target: RowTarget] }>();

const closed = ref(new Set<string>());
const rows = computed(() => treeRows(tree, (key) => !isSearching && closed.value.has(key)));

/** Whether a row holds the selection: the open file, or its owner while that's the scope. */
function isCurrent(row: TreeRow): boolean {
	if (openFileId === undefined) {
		return false;
	}
	return "fileId" in row
		? row.fileId === openFileId
		: row.group.kind === scope && row.group.fileIds.includes(openFileId);
}

/** The one row in the Tab order. */
const active = ref<string>();
const activeIndex = computed(() => {
	const { from, to } = span.value;
	const wanted = [
		rows.value.findIndex(({ key }) => key === active.value),
		rows.value.findIndex(isCurrent),
	];
	return wanted.find((index) => index >= from && index < to) ?? from;
});

const list = useTemplateRef("list");
const { items, span, count, isLong, isTooTall, reach, turnTo } = useWindowedRows(list, {
	rows: () => rows.value,
	weightOf: () => 1,
	kept: () => [activeIndex.value],
	stops: () => [activeIndex.value],
});
useMeasuredHeight(useTemplateRef("tools"), "--list-head");
/** What's on the page, with the row of each item that isn't a gap. */
const shown = computed(() =>
	items.value.map(({ index, gap }) => ({
		index,
		gap,
		row: gap === undefined ? rows.value[index] : undefined,
	})),
);
const focus = (index: number) => reach(index, "", (row) => row.focus());

function toggle(key: string): void {
	if (!closed.value.delete(key)) {
		closed.value.add(key);
	}
}

function choose(row: TreeRow): void {
	if ("fileId" in row) {
		emit("select", { kind: "file", fileIds: [row.fileId] });
		return;
	}
	const { kind, fileIds } = row.group;
	if (kind === "system" || kind === "subsystem") {
		emit("select", { kind, fileIds });
	} else {
		// These two groups are no scope, so there's nothing to select.
		toggle(row.key);
	}
}

/** Right opens a group and then goes into it. Left closes it, or goes to the group around. */
function onKeydown(event: KeyboardEvent, row: TreeRow, index: number): void {
	if (event.key === "Enter" || event.key === " ") {
		event.preventDefault();
		choose(row);
		return;
	}
	const next = rowAfterKey(event, index, count.value);
	if (next !== undefined) {
		event.preventDefault();
		void focus(next);
		return;
	}
	const isOpen = "group" in row && row.isOpen;
	if (event.key === "ArrowRight" && "group" in row) {
		event.preventDefault();
		if (isOpen) {
			void focus(index + 1);
		} else {
			toggle(row.key);
		}
	} else if (event.key === "ArrowLeft") {
		event.preventDefault();
		if (isOpen && !isSearching) {
			toggle(row.key);
		} else {
			const around = rows.value.slice(0, index).findLastIndex(({ level }) => level < row.level);
			if (around !== -1) {
				void focus(around);
			}
		}
	}
}

/** Opens the groups around the open file, and brings its row into view. */
async function showOpenFile(): Promise<void> {
	if (openFileId === undefined) {
		return;
	}
	const fileId = openFileId;
	const around = (groups: Array<TreeGroup>): Array<string> =>
		groups
			.filter(({ fileIds }) => fileIds.includes(fileId))
			.flatMap(({ kind, id, groups: inside }) => [`${kind} ${id}`, ...around(inside)]);
	for (const key of around(tree)) {
		closed.value.delete(key);
	}
	const key = `file ${fileId}`;
	// Only now, since the open groups are another list of rows.
	const index = rows.value.findIndex((row) => row.key === key);
	if (index === -1) {
		return;
	}
	active.value = key;
	await reach(index, "", (row) => row.scrollIntoView({ block: "nearest" }));
}
watch(() => openFileId, showOpenFile);
onMounted(showOpenFile);
</script>

<template>
	<div v-if="isLong" ref="tools" class="tree-tools">
		<ListPages
			:name="pagesName"
			rows="Rows"
			:span="span"
			:count="count"
			:is-too-tall="isTooTall"
			@turn="turnTo"
		/>
	</div>
	<div ref="list" class="tree" :class="{ 'is-windowed': isLong }" role="tree" :aria-label="label">
		<template v-for="{ index, gap, row } in shown" :key="row?.key ?? `gap ${index}`">
			<div
				v-if="row === undefined"
				:data-at="index"
				data-gap
				aria-hidden="true"
				:style="{ blockSize: `${gap}px` }"
			/>
			<div
				v-else
				role="treeitem"
				class="nav-row"
				:data-at="index"
				:data-key="row.key"
				:data-file="'fileId' in row ? row.fileId : undefined"
				:style="{ '--level': row.level }"
				:aria-level="row.level"
				:aria-posinset="row.position"
				:aria-setsize="row.siblings"
				:aria-expanded="'group' in row ? row.isOpen : undefined"
				:aria-current="isCurrent(row) ? 'true' : undefined"
				:tabindex="index === activeIndex ? 0 : -1"
				@click="choose(row)"
				@focus="active = row.key"
				@keydown="onKeydown($event, row, index)"
			>
				<template v-if="'group' in row">
					<span class="tree-toggle" aria-hidden="true" @click.stop="toggle(row.key)">
						<component :is="row.isOpen ? ChevronDown : ChevronRight" :size="16" />
					</span>
					<span class="file-text">{{ row.group.name }}</span>
					<small> {{ countOf(row.group) }}<span class="visually-hidden"> reviewed</span> </small>
				</template>
				<FileLabel v-else v-bind="describe(row.fileId)" />
			</div>
		</template>
	</div>
</template>

<style>
/* It stays over the list, across the room that the list has around it. */
.tree-tools {
	--list-head: 0px;
	position: sticky;
	z-index: 1;
	inset-block-start: var(--header-cover, 0px);
	margin-inline: calc(-1 * var(--ui--spacing--sm));
	padding: var(--ui--spacing--sm) var(--ui--spacing--md);
	border-block-end: 1px solid var(--ui--base--line);
	background: var(--ui--base--page);
}

/* A short window leaves the list a few rows, which these would cover. */
@media (max-height: 50rem) {
	.tree-tools {
		position: static;
	}

	.tree {
		--list-head: 0px;
	}
}

/* Browsers differ on whether what sticks goes up to the list's edge or to its padding. */
.navigator-list:has(.tree-tools) {
	padding-block-start: 0;
}

/* The rows' own code keeps the place, and two corrections would add up. */
.tree.is-windowed {
	overflow-anchor: none;
}

.tree > .nav-row {
	padding-inline-start: calc(var(--ui--spacing--sm) + (var(--level) - 1) * 1rem);
}

.tree > .nav-row > small {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
	white-space: nowrap;
}

.tree-toggle {
	display: grid;
	flex-shrink: 0;
	place-items: center;
	inline-size: 1.5rem;
	block-size: 1.5rem;
	margin-inline-start: -0.25rem;
	border-radius: 0.3125rem;
	color: var(--ui--base--muted);
}

.tree-toggle:hover {
	background: var(--ui--base--raised);
	color: var(--ui--base--text);
}
</style>
