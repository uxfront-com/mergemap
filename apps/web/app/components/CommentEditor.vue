<script setup lang="ts">
import { UiButton, UiField } from "@mergemap/ui";
import { onMounted, ref, useId, useTemplateRef } from "vue";

import type { ReviewProvider } from "../review/provider";

const { where, draft, saved } = defineProps<{
	/** What the comment is on, like `line 89`. */
	where: string;
	/** What was typed here before. */
	draft: string;
	/** What's saved of it, which is behind what's typed until each save is done. */
	saved: string;
	/** Whether work is being saved at all. */
	isSaved: boolean;
	savedWhere: ReviewProvider["savedWhere"];
}>();
const emit = defineEmits<{ input: [body: string]; add: [body: string]; close: [] }>();

const id = useId();
const body = ref(draft);
const error = ref<string>();

const editor = useTemplateRef("editor");
const focus = () => document.getElementById(id)?.focus({ preventScroll: true });
onMounted(() => {
	focus();
	// Its buttons come into view with it, and the line it's about stays.
	editor.value?.scrollIntoView({ block: "nearest" });
});

function type(text: string): void {
	body.value = text;
	error.value = undefined;
	emit("input", text);
}

function add(): void {
	if (body.value.trim() === "") {
		error.value = "Write a comment first.";
		focus();
	} else {
		emit("add", body.value);
	}
}

function closeOnEscape(event: KeyboardEvent): void {
	// While text is being composed, Escape cancels the composition.
	if (!event.isComposing) {
		event.preventDefault();
		emit("close");
	}
}
</script>

<template>
	<form
		ref="editor"
		class="comment-editor"
		novalidate
		@submit.prevent="add"
		@keydown.esc="closeOnEscape"
	>
		<UiField
			:id="id"
			control="textarea"
			:label="`Comment on ${where}`"
			:error="error"
			:model-value="body"
			@update:model-value="type"
		/>
		<div class="comment-actions">
			<small v-if="isSaved && body !== '' && body === saved">Saved {{ savedWhere }}</small>
			<UiButton label="Close" variant="quiet" @click="emit('close')" />
			<UiButton label="Add comment" type="submit" />
		</div>
	</form>
</template>

<style>
.comment-editor {
	display: grid;
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--md);
	scroll-margin-block: var(--ui--spacing--sm);
	border: 1px solid var(--ui--base--edge);
	border-radius: var(--ui--base--radius);
	background: var(--ui--base--panel);
}

.comment-actions {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	justify-content: flex-end;
	gap: var(--ui--spacing--sm);
}

.comment-actions > small {
	margin-inline-end: auto;
	color: var(--ui--base--muted);
}
</style>
