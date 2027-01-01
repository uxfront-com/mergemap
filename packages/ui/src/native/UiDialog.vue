<script setup lang="ts">
import { onBeforeUnmount, useTemplateRef, watchPostEffect } from "vue";

import { dialogEmits, dialogProps } from "../contracts";
import type { DialogSlots } from "../contracts";
import { controlsIn, keepTabInside } from "../keep-tab-inside";
import UiButton from "./UiButton.vue";

const props = defineProps(dialogProps);
const emit = defineEmits(dialogEmits);
defineSlots<DialogSlots>();

const dialog = useTemplateRef("dialog");
const content = useTemplateRef("content");

watchPostEffect(() => {
	if (!props.open) {
		dialog.value?.close();
	} else if (dialog.value?.open === false) {
		dialog.value.showModal();
		// The browser starts on the close button, which comes first.
		if (content.value !== null) {
			controlsIn(content.value)[0]?.focus();
		}
	}
});

// The browser gives focus back only from a dialog that's still in the page.
onBeforeUnmount(() => dialog.value?.close());

function onKeydown(event: KeyboardEvent): void {
	// While text is being composed, Escape cancels the composition.
	if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) {
		event.preventDefault();
		emit("close", "escape");
	}
	keepTabInside(event);
}

/** Any other way to ask, like the back gesture on Android. A file input's `cancel` bubbles here. */
function onCancel(event: Event): void {
	if (event.target === dialog.value) {
		event.preventDefault();
		emit("close", "escape");
	}
}

/** The browser closed it, and not the caller. It says so late, when the dialog may be open again. */
function onClose(): void {
	if (props.open && dialog.value?.open === false) {
		emit("close", "closed");
	}
}

/**
 * A form with `method="dialog"` would close the dialog itself, so it asks instead. The button that
 * sends a form can set the method too.
 */
function onSubmit(event: SubmitEvent): void {
	const form = event.target as HTMLFormElement;
	const method = event.submitter?.getAttribute("formmethod") ?? form.getAttribute("method");
	const isOurs = form.closest("dialog") === dialog.value;
	if (method?.toLowerCase() === "dialog" && isOurs && !event.defaultPrevented) {
		event.preventDefault();
		emit("close", "closed");
	}
}

// The content covers the dialog's box, so a press on the element itself is on its backdrop. It has to
// start there too, or letting go outside after selecting text would close the dialog.
let pressedBackdrop = false;

function onMousedown(event: MouseEvent): void {
	pressedBackdrop = event.target === dialog.value;
}

function onClick(event: MouseEvent): void {
	if (pressedBackdrop && event.target === dialog.value) {
		emit("close", "backdrop");
	}
}
</script>

<template>
	<dialog
		:id="id"
		ref="dialog"
		class="ui-dialog"
		:aria-labelledby="`${id}-title`"
		:aria-describedby="description ? `${id}-description` : undefined"
		@keydown="onKeydown"
		@cancel="onCancel"
		@close="onClose"
		@submit="onSubmit"
		@mousedown="onMousedown"
		@click="onClick"
	>
		<div class="ui-dialog-panel">
			<header class="ui-dialog-header">
				<h2 :id="`${id}-title`" class="ui-dialog-title">{{ title }}</h2>
				<UiButton label="Close" variant="quiet" icon-only @click="emit('close', 'close-button')">
					<template #icon>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
							<path d="M18 6 6 18M6 6l12 12" stroke-linecap="round" />
						</svg>
					</template>
				</UiButton>
				<p v-if="description" :id="`${id}-description`" class="ui-dialog-description">
					{{ description }}
				</p>
			</header>
			<div ref="content" class="ui-dialog-content">
				<div v-if="$slots.default" class="ui-dialog-body"><slot /></div>
				<footer v-if="$slots.actions" class="ui-dialog-actions"><slot name="actions" /></footer>
			</div>
		</div>
	</dialog>
</template>

<style>
.ui-dialog {
	box-sizing: border-box;
	inline-size: min(28.75rem, 100vw - 2rem);
	max-block-size: calc(100dvh - 2rem);
	margin: auto;
	padding: 0;
	overflow: hidden;
	border: 1px solid var(--ui--base--line);
	border-radius: calc(var(--ui--base--radius) * 1.5);
	background: var(--ui--base--panel);
	box-shadow: 0 1.25rem 4rem rgb(0 0 0 / 50%);
	color: var(--ui--base--text);
	font-family: var(--ui--typography--family);
	font-size: var(--ui--typography--body);
	line-height: 1.5;
	opacity: 1;
	transition: opacity var(--ui--motion--slow) var(--ui--motion--easing);
}

.ui-dialog[open] {
	display: flex;
}

@starting-style {
	.ui-dialog[open] {
		opacity: 0;
	}
}

.ui-dialog::backdrop {
	background: rgb(3 6 9 / 68%);
}

.ui-dialog-panel,
.ui-dialog-content {
	display: flex;
	flex: 1;
	flex-direction: column;
	min-block-size: 0;
	min-inline-size: 0;
}

.ui-dialog-header {
	display: grid;
	grid-template-columns: minmax(0, 1fr) auto;
	align-items: center;
	gap: var(--ui--spacing--xs) var(--ui--spacing--sm);
	padding: var(--ui--spacing--md) var(--ui--spacing--lg);
}

.ui-dialog-title {
	margin: 0;
	color: inherit;
	font-size: var(--ui--typography--title);
	font-weight: 600;
	line-height: 1.3;
	overflow-wrap: anywhere;
}

.ui-dialog-description {
	grid-column: 1 / -1;
	margin: 0;
	color: var(--ui--base--muted);
	overflow-wrap: anywhere;
}

.ui-dialog-body {
	flex: 1;
	min-block-size: 0;
	padding: var(--ui--spacing--sm) var(--ui--spacing--lg) var(--ui--spacing--lg);
	overflow-y: auto;
	overflow-wrap: anywhere;
}

.ui-dialog-body:focus-visible {
	outline: var(--ui--focus--width) solid var(--ui--focus--ring);
	outline-offset: calc(-1 * var(--ui--focus--width));
}

.ui-dialog-actions {
	display: flex;
	flex-wrap: wrap;
	justify-content: flex-end;
	gap: var(--ui--spacing--sm);
	padding: var(--ui--spacing--md) var(--ui--spacing--lg);
	border-block-start: 1px solid var(--ui--base--line);
}
</style>
