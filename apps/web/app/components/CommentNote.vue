<script setup lang="ts">
import { UiButton } from "@mergemap/ui";
import { useTemplateRef, watch } from "vue";

import type { Standing } from "../stores/sync";
import type { Comment } from "../stores/work";
import SyncStatus from "./SyncStatus.vue";

const { isRemoved } = defineProps<{
	comment: Comment;
	/** What the comment is on, like `line 89`. */
	where: string;
	/** Why it isn't below a line, when it has none here. */
	message?: string;
	/** Whether it was just removed, and can still come back. */
	isRemoved: boolean;
	/** Whether it can only be read, as on an earlier comparison. */
	isReadOnly: boolean;
	/** Where it stands with the service, when it's sent to one. */
	standing?: Standing;
}>();
const emit = defineEmits<{ remove: []; restore: [] }>();

const note = useTemplateRef("note");
// One button takes the other's place, and the focus with it.
watch(
	() => isRemoved,
	() => note.value?.querySelector("button")?.focus(),
	{ flush: "post" },
);
</script>

<template>
	<article ref="note" class="comment-note" :data-comment="comment.id">
		<template v-if="isRemoved">
			<p>Comment removed.</p>
			<UiButton key="undo" label="Undo" variant="quiet" @click="emit('restore')" />
		</template>
		<template v-else>
			<div>
				<p>
					<strong>Your comment on {{ where }}</strong>
				</p>
				<p class="comment-body">{{ comment.body }}</p>
				<p v-if="message" class="note-message">{{ message }}</p>
				<SyncStatus v-if="standing" :standing="standing" />
			</div>
			<UiButton
				v-if="!isReadOnly"
				key="remove"
				label="Remove"
				variant="quiet"
				@click="emit('remove')"
			/>
		</template>
	</article>
</template>

<style>
.comment-note {
	display: flex;
	align-items: start;
	justify-content: space-between;
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--sm) var(--ui--spacing--md);
	border: 1px solid var(--ui--base--line);
	border-radius: var(--ui--base--radius);
	background: var(--ui--base--panel);
}

.comment-note > div {
	min-inline-size: 0;
}

.comment-note > .ui-button {
	flex-shrink: 0;
}

.comment-body {
	white-space: pre-wrap;
}
</style>
