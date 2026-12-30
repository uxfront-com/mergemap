<script setup lang="ts">
import { buttonEmits, buttonProps } from "../contracts";
import type { ButtonSlots } from "../contracts";

defineProps(buttonProps);
const emit = defineEmits(buttonEmits);
defineSlots<ButtonSlots>();
</script>

<template>
	<button
		class="ui-button"
		:type="type"
		:disabled="disabled"
		:aria-pressed="pressed"
		:aria-label="iconOnly ? label : undefined"
		:data-variant="variant"
		:data-icon-only="iconOnly ? '' : undefined"
		@click="emit('click', $event)"
	>
		<span v-if="$slots.icon" class="ui-button-icon" aria-hidden="true"><slot name="icon" /></span>
		<template v-if="!iconOnly">{{ label }}</template>
	</button>
</template>

<style>
.ui-button {
	box-sizing: border-box;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: var(--ui--spacing--sm);
	min-block-size: 2.25rem;
	margin: 0;
	padding: var(--ui--spacing--xs) var(--ui--spacing--md);
	border: 1px solid transparent;
	border-radius: var(--ui--base--radius);
	background: transparent;
	color: var(--ui--base--text);
	font-family: var(--ui--typography--family);
	font-size: var(--ui--typography--body);
	font-weight: 500;
	line-height: 1.25;
	cursor: pointer;
	transition: background-color var(--ui--motion--fast) var(--ui--motion--easing);
}

.ui-button[data-variant="primary"] {
	background: var(--ui--base--action);
	color: var(--ui--base--onAction);
}

.ui-button[data-variant="secondary"] {
	border-color: var(--ui--base--line);
	background: var(--ui--base--raised);
}

.ui-button[data-icon-only] {
	min-inline-size: 2.25rem;
	padding-inline: var(--ui--spacing--xs);
}

.ui-button-icon {
	display: inline-flex;
}

.ui-button-icon > svg {
	inline-size: 1rem;
	block-size: 1rem;
}

@media (hover: hover) {
	.ui-button:hover:enabled {
		background: color-mix(in srgb, var(--ui--base--text) 12%, var(--ui--base--raised));
	}

	.ui-button[data-variant="primary"]:hover:enabled {
		background: color-mix(in srgb, black 15%, var(--ui--base--action));
	}
}

.ui-button[aria-pressed="true"] {
	border-color: var(--ui--focus--ring);
	color: var(--ui--focus--ring);
}

.ui-button[data-variant="primary"][aria-pressed="true"] {
	border-color: var(--ui--base--onAction);
	color: var(--ui--base--onAction);
}

.ui-button:disabled {
	border: 1px dashed var(--ui--base--line);
	background: transparent;
	color: var(--ui--base--muted);
	cursor: not-allowed;
}

.ui-button:focus-visible {
	outline: var(--ui--focus--width) solid var(--ui--focus--ring);
	outline-offset: var(--ui--focus--offset);
}

@media (pointer: coarse) {
	.ui-button {
		min-block-size: 2.75rem;
	}

	.ui-button[data-icon-only] {
		min-inline-size: 2.75rem;
	}
}
</style>
