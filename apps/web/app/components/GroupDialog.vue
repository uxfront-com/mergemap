<script setup lang="ts">
import type { SnapshotManifest } from "@mergemap/contracts";
import { UiButton, UiDialog } from "@mergemap/ui";
import { computed } from "vue";

import type { GroupPreview } from "../review/groups";
import { pathOf } from "../review/selection";
import { groupSentence } from "../review/words";

const { preview, manifest } = defineProps<{
	/** What the reviewer is shown. The dialog is open while there is one. */
	preview?: GroupPreview;
	manifest: SnapshotManifest;
	/** Whether the group changed since it was shown, so nothing was marked. */
	isStale: boolean;
	/** Whether the group as it is now can be opened from here. */
	opensNewest: boolean;
	/** What may be missing from the group. */
	note?: string;
	/** Why the last try marked nothing, when that isn't about the group. */
	problem?: string;
	/** Whether a filter is on, which this doesn't follow. */
	isFiltering: boolean;
}>();
const emit = defineEmits<{ close: []; confirm: []; reopen: [] }>();

const paths = computed(() => new Map(manifest.files.map((file) => [file.fileId, pathOf(file)])));
const pathsOf = (fileIds: Array<string>) =>
	fileIds.map((fileId) => ({ fileId, path: paths.value.get(fileId) ?? fileId }));
const files = (count: number): string => `${count} ${count === 1 ? "file" : "files"}`;
</script>

<template>
	<UiDialog
		id="group-dialog"
		title="Review as a group"
		:description="preview && groupSentence(preview.pattern)"
		:open="preview !== undefined"
		@close="emit('close')"
	>
		<div v-if="preview" class="group-preview">
			<p v-if="isStale" role="alert">
				This group has changed since you opened it, so nothing was marked.
				<template v-if="!opensNewest">Open this review from the latest mergemap run.</template>
			</p>
			<p v-else-if="problem" role="alert">{{ problem }}</p>
			<dl>
				<dt>In the group</dt>
				<dd>{{ files(preview.reviewed.length + preview.unreviewed.length) }}</dd>
				<dt>Already reviewed</dt>
				<dd>{{ files(preview.reviewed.length) }}</dd>
				<dt>New marks</dt>
				<dd>{{ preview.unreviewed.length }}</dd>
				<dt>Not in the group</dt>
				<dd>{{ files(preview.pattern.exceptions.length) }}</dd>
			</dl>
			<p v-if="note">{{ note }}</p>
			<p v-if="isFiltering">The search and filters don't change what's marked.</p>
			<ul v-if="preview.pattern.exceptions.length > 0" class="group-exceptions">
				<li v-for="{ fileId, reason } in preview.pattern.exceptions" :key="fileId">
					{{ paths.get(fileId) ?? fileId }}
					<small>{{ reason }}</small>
				</li>
			</ul>
			<details v-if="preview.reviewed.length > 0">
				<summary>Already reviewed: {{ files(preview.reviewed.length) }}</summary>
				<ul>
					<li v-for="{ fileId, path } in pathsOf(preview.reviewed)" :key="fileId">{{ path }}</li>
				</ul>
			</details>
			<details>
				<summary>To be marked: {{ files(preview.unreviewed.length) }}</summary>
				<ul>
					<li v-for="{ fileId, path } in pathsOf(preview.unreviewed)" :key="fileId">{{ path }}</li>
				</ul>
			</details>
		</div>
		<template #actions>
			<UiButton label="Cancel" @click="emit('close')" />
			<UiButton
				v-if="isStale && opensNewest"
				label="Open the group as it is now"
				variant="primary"
				@click="emit('reopen')"
			/>
			<UiButton
				v-else-if="!isStale && preview && preview.unreviewed.length > 0"
				:label="`Mark ${files(preview.unreviewed.length)} as reviewed`"
				variant="primary"
				@click="emit('confirm')"
			/>
		</template>
	</UiDialog>
</template>

<style>
.group-preview {
	display: grid;
	gap: var(--ui--spacing--md);
}

.group-preview > dl {
	display: grid;
	grid-template-columns: max-content 1fr;
	gap: var(--ui--spacing--xs) var(--ui--spacing--xl);
}

.group-preview dt {
	color: var(--ui--base--muted);
}

.group-preview ul {
	margin: 0;
	padding-inline-start: var(--ui--spacing--lg);
}

.group-exceptions small {
	display: block;
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

.group-preview summary {
	padding-block: var(--ui--spacing--xs);
	border-radius: 0.3125rem;
	cursor: pointer;
}
</style>
