<script setup lang="ts">
import { UiButton, UiDialog } from "@mergemap/ui";
import { computed, ref, useTemplateRef, watch } from "vue";

import { reviewNames } from "../review/map-text";
import type { Review } from "../review/provider";
import { draftTitle, itemText, unsentWords } from "../review/sync-text";
import { useSyncStore } from "../stores/sync";
import SyncStatus from "./SyncStatus.vue";

/**
 * The button that says how much isn't synced, and the list it opens. A review that isn't shared has
 * it only for the drafts of earlier comparisons.
 */
const { review } = defineProps<{ review: Review }>();
const sync = useSyncStore();

const isOpen = ref(false);
const names = computed(() => reviewNames(review));
const items = computed(() => sync.items.map((item) => ({ item, ...itemText(item, names.value) })));
const drafts = computed(() =>
	sync.oldDrafts.map((draft) => ({
		id: draft.id,
		body: draft.body,
		title: draftTitle(draft, names.value),
	})),
);
const count = computed(() => items.value.length + drafts.value.length);
const words = computed(() => unsentWords(count.value, sync.isTracked));

/** What the last press did, for a screen reader too. */
const message = ref("");
watch(isOpen, () => (message.value = ""));
const status = useTemplateRef("status");
// The button that discards an item goes away with it, and the focus would leave the dialog.
watch(
	count,
	() => {
		if (isOpen.value && document.activeElement === document.body) {
			status.value?.focus();
		}
	},
	{ flush: "post" },
);
async function copy(text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
		message.value = "The text is copied.";
	} catch {
		message.value = "This browser didn't copy the text. Select it, and copy it yourself.";
	}
}
</script>

<template>
	<UiButton v-if="count > 0" :label="words.label" @click="isOpen = true" />
	<SyncStatus v-else-if="sync.isTracked" :standing="{ state: 'synced' }" />
	<!-- A dialog has a header of its own, which can't be inside the page's. -->
	<Teleport to="body">
		<UiDialog
			id="unsent-dialog"
			:title="words.title"
			:description="words.description"
			:open="isOpen"
			@close="isOpen = false"
		>
			<p ref="status" role="status" tabindex="-1">{{ message }}</p>
			<ul v-if="count > 0" class="rows" :aria-label="words.title">
				<li v-for="{ item, title, body } in items" :key="item.id" class="row">
					<h3>{{ title }}</h3>
					<p v-if="body" class="row-text">{{ body }}</p>
					<SyncStatus :standing="{ state: item.state, reason: item.reason, item }" />
					<UiButton v-if="body" label="Copy text" variant="quiet" @click="copy(body)" />
				</li>
				<li v-for="{ id, title, body } in drafts" :key="id" class="row">
					<h3>{{ title }}</h3>
					<p class="row-text">{{ body }}</p>
					<div class="unsent-actions">
						<UiButton label="Copy text" variant="quiet" @click="copy(body)" />
						<UiButton label="Discard" variant="quiet" @click="sync.discard(id)" />
					</div>
				</li>
			</ul>
		</UiDialog>
	</Teleport>
</template>

<style>
.unsent-actions {
	display: flex;
	gap: var(--ui--spacing--sm);
}
</style>
