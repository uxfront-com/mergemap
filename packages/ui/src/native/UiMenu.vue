<script setup lang="ts">
import { shallowRef, useTemplateRef } from "vue";

import { menuEmits, menuProps } from "../contracts";
import type { MenuItem } from "../contracts";
import UiButton from "./UiButton.vue";

defineProps(menuProps);
const emit = defineEmits(menuEmits);

const menu = useTemplateRef("menu");
const open = shallowRef(false);

const itemElements = (): Array<HTMLElement> => [
	...(menu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
];

function onToggle(event: ToggleEvent): void {
	open.value = event.newState === "open";
}

/** Closing the popover gives focus back to the button. */
function choose(item: MenuItem): void {
	if (item.disabled !== true) {
		menu.value?.hidePopover();
		emit("select", item.value);
	}
}

function onKeydown(event: KeyboardEvent): void {
	const items = itemElements();
	const current = items.indexOf(document.activeElement as HTMLElement);
	const target = new Map([
		["ArrowDown", (current + 1) % items.length],
		["ArrowUp", current <= 0 ? items.length - 1 : current - 1],
		["Home", 0],
		["End", items.length - 1],
	]).get(event.key);
	if (target !== undefined) {
		event.preventDefault();
		items[target]?.focus();
	} else if (event.key === "Escape") {
		// A dialog around the menu reads this as handled, and stays open.
		event.preventDefault();
		menu.value?.hidePopover();
	} else if (event.key === "Tab") {
		// This puts focus back on the button. Tab moves on from there, and Shift+Tab stops on it.
		menu.value?.hidePopover();
		if (event.shiftKey) {
			event.preventDefault();
		}
	}
}
</script>

<template>
	<div class="ui-menu">
		<UiButton
			:id="`${id}-trigger`"
			class="ui-menu-trigger"
			:label="label"
			:disabled="disabled"
			:popovertarget="id"
			aria-haspopup="menu"
			:aria-expanded="open"
			:aria-controls="id"
		>
			<template #icon>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path d="m6 9 6 6 6-6" stroke-linecap="round" stroke-linejoin="round" />
				</svg>
			</template>
		</UiButton>
		<div
			:id="id"
			ref="menu"
			class="ui-menu-list"
			popover="auto"
			role="menu"
			:aria-labelledby="`${id}-trigger`"
			@toggle="onToggle"
			@keydown="onKeydown"
		>
			<!-- The browser focuses the item with `autofocus` as the popover opens. -->
			<button
				v-for="(item, index) in items"
				:key="item.value"
				class="ui-menu-item"
				type="button"
				role="menuitem"
				tabindex="-1"
				:autofocus="index === 0"
				:aria-disabled="item.disabled ? 'true' : undefined"
				@click="choose(item)"
			>
				{{ item.label }}
			</button>
		</div>
	</div>
</template>

<style>
.ui-menu {
	display: inline-block;
}

.ui-menu-trigger {
	flex-direction: row-reverse;
}

/* The button that opens a popover is its anchor. */
.ui-menu-list {
	position-area: block-end span-inline-end;
	position-try-fallbacks:
		flip-block,
		flip-inline,
		flip-block flip-inline;
	box-sizing: border-box;
	min-inline-size: 11rem;
	max-inline-size: min(20rem, 100vw - 2rem);
	max-block-size: min(24rem, 50dvh);
	margin: var(--ui--spacing--xs) 0;
	padding: var(--ui--spacing--xs);
	overflow-y: auto;
	border: 1px solid var(--ui--base--line);
	border-radius: var(--ui--base--radius);
	background: var(--ui--base--raised);
	box-shadow: 0 0.5rem 1.5rem rgb(0 0 0 / 50%);
	color: var(--ui--base--text);
	opacity: 1;
	transition: opacity var(--ui--motion--fast) var(--ui--motion--easing);
}

@starting-style {
	.ui-menu-list:popover-open {
		opacity: 0;
	}
}

.ui-menu-item {
	box-sizing: border-box;
	display: block;
	inline-size: 100%;
	min-block-size: 2rem;
	margin: 0;
	padding: var(--ui--spacing--xs) var(--ui--spacing--sm);
	border: 0;
	border-radius: calc(var(--ui--base--radius) - var(--ui--spacing--xs));
	background: transparent;
	color: inherit;
	font-family: var(--ui--typography--family);
	font-size: var(--ui--typography--body);
	line-height: 1.25;
	text-align: start;
	overflow-wrap: anywhere;
	cursor: pointer;
}

.ui-menu-item:is(:hover, :focus) {
	background: color-mix(in srgb, var(--ui--base--text) 12%, var(--ui--base--raised));
}

.ui-menu-item[aria-disabled="true"] {
	background: transparent;
	color: var(--ui--base--muted);
	cursor: not-allowed;
}

/* Inside the item, since the list clips what's outside it. */
.ui-menu-item:focus-visible {
	outline: var(--ui--focus--width) solid var(--ui--focus--ring);
	outline-offset: calc(-1 * var(--ui--focus--width));
}

@media (pointer: coarse) {
	.ui-menu-item {
		min-block-size: 2.75rem;
	}
}
</style>
