<script setup lang="ts">
import { ChevronDown, ChevronRight } from "@lucide/vue";
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from "vue";

import type { Scope } from "../review/address";
import { treeRows } from "../review/navigator";
import type { TreeGroup, TreeRow } from "../review/navigator";
import FileLabel from "./FileLabel.vue";
import { stepTo } from "./step-focus";

const { tree, openFileId, scope, isSearching, describe } = defineProps<{
	/** The groups that show, with only the files a filter keeps. */
	tree: Array<TreeGroup>;
	openFileId?: string;
	scope: Scope;
	/** While a filter is on, every group is open, so each match shows with its parents. */
	isSearching: boolean;
	marked: ReadonlySet<string>;
	/** What a row says of a file. */
	describe: (fileId: string) => {
		name: string;
		detail?: string;
		isMarked: boolean;
		findings: number;
	};
}>();
const emit = defineEmits<{
	select: [target: { kind: "system" | "subsystem" | "file"; fileIds: Array<string> }];
}>();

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
const activeKey = computed(() => {
	const isHere = rows.value.some(({ key }) => key === active.value);
	return isHere ? active.value : (rows.value.find(isCurrent) ?? rows.value[0])?.key;
});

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

const list = useTemplateRef("list");
const elementOf = (key: string | undefined) =>
	list.value?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key ?? "")}"]`);

/** Right opens a group and then goes into it. Left closes it, or goes to the group around. */
function onKeydown(event: KeyboardEvent, row: TreeRow, index: number): void {
	if (event.key === "Enter" || event.key === " ") {
		event.preventDefault();
		choose(row);
		return;
	}
	const isOpen = "group" in row && row.isOpen;
	if (event.key === "ArrowRight" && "group" in row) {
		event.preventDefault();
		if (isOpen) {
			elementOf(rows.value[index + 1]?.key)?.focus();
		} else {
			toggle(row.key);
		}
	} else if (event.key === "ArrowLeft") {
		event.preventDefault();
		if (isOpen && !isSearching) {
			toggle(row.key);
		} else {
			const around = rows.value.slice(0, index).findLast(({ level }) => level < row.level);
			elementOf(around?.key)?.focus();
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
	active.value = `file ${fileId}`;
	await nextTick();
	elementOf(active.value)?.scrollIntoView({ block: "nearest" });
}
watch(() => openFileId, showOpenFile);
onMounted(showOpenFile);
</script>

<template>
	<div
		ref="list"
		class="tree"
		role="tree"
		aria-label="Changed files"
		@keydown="stepTo($event, '[role=treeitem]')"
	>
		<div
			v-for="(row, index) in rows"
			:key="row.key"
			role="treeitem"
			class="nav-row"
			:data-key="row.key"
			:data-file="'fileId' in row ? row.fileId : undefined"
			:style="{ '--level': row.level }"
			:aria-level="row.level"
			:aria-expanded="'group' in row ? row.isOpen : undefined"
			:aria-current="isCurrent(row) ? 'true' : undefined"
			:tabindex="row.key === activeKey ? 0 : -1"
			@click="choose(row)"
			@focus="active = row.key"
			@keydown="onKeydown($event, row, index)"
		>
			<template v-if="'group' in row">
				<span class="tree-toggle" aria-hidden="true" @click.stop="toggle(row.key)">
					<component :is="row.isOpen ? ChevronDown : ChevronRight" :size="16" />
				</span>
				<span class="file-text">{{ row.group.name }}</span>
				<small>
					{{ row.group.fileIds.filter((fileId) => marked.has(fileId)).length }} of
					{{ row.group.fileIds.length }}<span class="visually-hidden"> reviewed</span>
				</small>
			</template>
			<FileLabel v-else v-bind="describe(row.fileId)" />
		</div>
	</div>
</template>

<style>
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
