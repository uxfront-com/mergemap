<script setup lang="ts">
import type { FileChange, Pattern } from "@mergemap/contracts";
import { UiButton } from "@mergemap/ui";
import { computed } from "vue";

import { lineName } from "../review/address";
import type { FileLine, Selection } from "../review/address";
import { codeHunks, patchMessage } from "../review/code-lines";
import { previewGroup, totalsOf } from "../review/groups";
import { pathOf } from "../review/selection";
import { counted, editText, totalsText } from "../review/words";
import type { PatchState } from "../stores/patch";
import { useSyncStore } from "../stores/sync";
import GroupFailure from "./GroupFailure.vue";

/** One group in the reader: its edit, and one file's change that stands for all of them. */
const { pattern, name, file, patch, marked } = defineProps<{
	pattern: Pattern;
	name: string;
	/** The file that stands for the group. Nothing when no file of it has a whole diff. */
	file?: FileChange;
	/** That file's diff. */
	patch: PatchState;
	marked: ReadonlySet<string>;
}>();
const emit = defineEmits<{
	select: [change: Partial<Selection>];
	/** Asks for the diff again. */
	retry: [];
	/** Opens the group as it is now, after it couldn't be marked as it was. */
	reopen: [itemId: string];
}>();
const sync = useSyncStore();

/** How much of the change shows here. Its full diff has the rest. */
const MAX_HUNKS = 3;
const MAX_HUNK_LINES = 40;

/** The whole edit, where the group's name doesn't hold all of it already. */
const edit = computed(() => {
	const whole = pattern.transformation && editText(pattern.transformation);
	return whole === name ? undefined : whole;
});
const reviewed = computed(() => previewGroup(pattern, marked).reviewed.length);
const ready = computed(() => (patch.status === "ready" ? patch.patch : undefined));
const message = computed(() => ready.value && patchMessage(ready.value));
const hunks = computed(() =>
	ready.value?.content.kind === "hunks" ? codeHunks(ready.value.content.hunks) : [],
);
const shown = computed(() =>
	hunks.value.slice(0, MAX_HUNKS).flatMap(({ lines }) => {
		const first = lines.find(({ kind }) => kind !== "context") ?? lines[0];
		return first === undefined
			? []
			: [
					{
						at: first.at,
						lines: lines.slice(0, MAX_HUNK_LINES),
						more: Math.max(0, lines.length - MAX_HUNK_LINES),
					},
				];
	}),
);
const more = computed(() => Math.max(0, hunks.value.length - MAX_HUNKS));
const placeOf = ({ side, number }: FileLine): string =>
	`${side === "old" ? "Removed line" : "Line"} ${number}`;
</script>

<template>
	<section class="group-reader" aria-labelledby="group-title">
		<h3 id="group-title">{{ name }}</h3>
		<GroupFailure
			v-for="item in sync.failuresOf(pattern)"
			:key="item.id"
			:item="item"
			@reopen="emit('reopen', item.id)"
		/>
		<p v-if="edit" class="group-edit">{{ edit }}</p>
		<p v-else-if="!pattern.transformation">
			The edit's text stays on the machine that made this review.
		</p>
		<p>{{ totalsText(totalsOf(pattern)) }}, {{ reviewed }} reviewed</p>

		<p v-if="file === undefined">No file of this group has a complete diff to show here.</p>
		<template v-else>
			<h4>
				One of these files:
				<bdi class="group-path">{{ pathOf(file) }}</bdi>
			</h4>
			<UiButton label="Open its full diff" @click="emit('select', { fileId: file.fileId })" />
			<p v-if="patch.status === 'restricted'">
				This diff is restricted. GitHub doesn't let your account read this file.
			</p>
			<div v-else-if="patch.status === 'failed'" class="group-failed" role="alert">
				<p>This diff couldn't be loaded.</p>
				<UiButton label="Try again" @click="emit('retry')" />
			</div>
			<p v-else-if="patch.status === 'loading'">Loading the diff…</p>
			<p v-else-if="message">{{ message }}</p>
			<div v-for="{ at, lines, more: left } in shown" :key="lineName(at)" class="group-hunk">
				<button
					type="button"
					class="text-button"
					@click="emit('select', { fileId: file.fileId, line: at })"
				>
					{{ placeOf(at) }}
				</button>
				<table class="code">
					<caption class="visually-hidden">
						The change at
						{{ placeOf(at).toLowerCase() }}
					</caption>
					<thead class="visually-hidden">
						<tr>
							<th scope="col">Old line</th>
							<th scope="col">New line</th>
							<th scope="col">Change</th>
							<th scope="col">Code</th>
						</tr>
					</thead>
					<tbody>
						<tr v-for="line in lines" :key="lineName(line.at)" :class="`is-${line.kind}`">
							<td class="code-number">{{ line.oldNumber }}</td>
							<td class="code-number">{{ line.newNumber }}</td>
							<td class="code-sign">{{ line.sign }}</td>
							<td class="code-text">
								<code>{{ line.text }}</code>
								<small v-if="line.ending">{{ line.ending }}</small>
							</td>
						</tr>
					</tbody>
				</table>
				<p v-if="left > 0">{{ counted(left, "more line") }} in the full diff</p>
			</div>
			<p v-if="more > 0">{{ counted(more, "more change") }} in this file</p>
		</template>
	</section>
</template>

<style>
.group-reader {
	display: grid;
	grid-template-columns: minmax(0, 1fr);
	justify-items: start;
	gap: var(--ui--spacing--md);
	padding: var(--ui--spacing--lg);
	overflow-wrap: anywhere;
}

.group-reader > h3,
.group-reader > h4 {
	margin: 0;
}

.group-edit {
	white-space: pre-wrap;
}

.group-path {
	font-weight: 400;
}

.group-failed {
	display: grid;
	justify-items: start;
	gap: var(--ui--spacing--sm);
}

.group-hunk {
	justify-self: stretch;
	padding: var(--ui--spacing--sm);
	border: 1px solid var(--ui--base--line);
	border-radius: var(--ui--base--radius);
}
</style>
