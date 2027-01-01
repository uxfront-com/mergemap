<script setup lang="ts">
import { computed, useId } from "vue";

import type { Scope } from "../review/address";
import type { TreeGroup } from "../review/navigator";
import type { FileRow, RowTarget } from "./FileTree.vue";
import FileTree from "./FileTree.vue";

/** The changed files that no route of Plan has a step for, under the owners that Tree gives them. */
const { groups, hasPaths, isReadOnly, countOf } = defineProps<{
	/** Every group, whole. */
	groups: Array<TreeGroup>;
	/** The groups that show, with only the files a filter keeps. */
	shown: Array<TreeGroup>;
	/** Whether the review has a path at all. */
	hasPaths: boolean;
	/** Whether nothing can be marked here, so nothing asks for a review. */
	isReadOnly: boolean;
	openFileId?: string;
	scope: Scope;
	isSearching: boolean;
	countOf: (group: TreeGroup) => string;
	describe: (fileId: string) => FileRow;
}>();
const emit = defineEmits<{ select: [target: RowTarget] }>();

const id = useId();

const sentence = computed(() => {
	const count = groups.reduce((sum, { fileIds }) => sum + fileIds.length, 0);
	const isOne = count === 1;
	const number = count.toLocaleString("en");
	if (isReadOnly) {
		return hasPaths
			? `No route covers ${isOne ? "this file, so it's" : `these ${number} files, so they're`} listed here, by owner.`
			: `No route is known in this comparison, so ${isOne ? "its one file is" : `all ${number} files are`} listed here, by owner.`;
	}
	return hasPaths
		? `No route covers ${isOne ? "this file, so review it" : `these ${number} files, so review them`} here, by owner.`
		: `This review has no route, so review ${isOne ? "its one file" : `all ${number} files`} here, by owner.`;
});

/** A count is of the whole group, also while a filter hides some of its files, as a path's is. */
const wholeCountOf = ({ kind, id: groupId }: TreeGroup): string => {
	const whole = groups.find((group) => group.kind === kind && group.id === groupId);
	return whole === undefined ? "" : countOf(whole);
};
</script>

<template>
	<section class="nav-section nav-uncovered" :aria-labelledby="id">
		<h3 :id="id">Not on a route</h3>
		<p>{{ sentence }}</p>
		<FileTree
			label="Files not on a route"
			pages-name="files not on a route"
			:tree="shown"
			:open-file-id="openFileId"
			:scope="scope"
			:is-searching="isSearching"
			:count-of="wholeCountOf"
			:describe="describe"
			@select="emit('select', $event)"
		/>
	</section>
</template>

<style>
.nav-uncovered > p {
	padding: 0 var(--ui--spacing--sm) var(--ui--spacing--sm);
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}
</style>
