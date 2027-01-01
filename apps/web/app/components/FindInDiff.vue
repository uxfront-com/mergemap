<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";

import { elementAt } from "./windowed-rows";

/** Finds text in a long diff, whose lines the browser's own find can't see until they're drawn. */
const { lines, firstInView } = defineProps<{
	lines: ReadonlyArray<{ text: string }>;
	/** The line a first search starts from. */
	firstInView: () => number;
}>();
const emit = defineEmits<{
	/** Goes to a line. */
	find: [index: number];
	/** The line found last, while it still has the text. */
	mark: [index: number | undefined];
}>();

const text = ref("");
const lowered = computed(() => lines.map((line) => line.text.toLowerCase()));
const matches = computed(() => {
	const wanted = text.value.toLowerCase();
	return wanted === ""
		? []
		: lowered.value.flatMap((line, index) => (line.includes(wanted) ? [index] : []));
});
/** The line that was found last. */
const found = ref<number>();
const place = computed(() =>
	found.value === undefined ? 0 : matches.value.indexOf(found.value) + 1,
);

watch(
	() => (place.value === 0 ? undefined : found.value),
	(index) => emit("mark", index),
);

const status = computed(() => {
	const count = matches.value.length;
	if (text.value === "") {
		return "";
	}
	if (count === 0) {
		return "No line has this";
	}
	const all = `${count.toLocaleString("en")} ${count === 1 ? "line" : "lines"}`;
	return place.value === 0 ? all : `${place.value.toLocaleString("en")} of ${all}`;
});

/** Goes on from the line found last, or back with Shift, and around past either end. */
function go({ shiftKey: isBack, isComposing }: KeyboardEvent): void {
	if (isComposing) {
		return;
	}
	const from = found.value ?? firstInView();
	// The line that a changed search starts from can have it too.
	const isNew = place.value === 0;
	const next = isBack
		? (matches.value.findLast((index) => index < from) ?? matches.value.at(-1))
		: (matches.value.find((index) => index > from || (isNew && index === from)) ??
			matches.value[0]);
	if (next !== undefined) {
		found.value = next;
		emit("find", next);
	}
}

const field = useTemplateRef("field");
const isMac = /mac/i.test(navigator.platform);
/** The browser's shortcut comes here first. Pressed again here, it opens the browser's own find. */
function onShortcut(event: KeyboardEvent): void {
	const { key, altKey, ctrlKey, metaKey, shiftKey, target } = event;
	if (key.toLowerCase() !== "f" || ctrlKey === metaKey || altKey || shiftKey) {
		return;
	}
	// On a Mac, Ctrl+F moves the cursor of a text field.
	const isTyping = elementAt(target as Node)?.closest("input, textarea");
	const isShown = field.value?.checkVisibility() && !document.querySelector("dialog[open]");
	if (!isShown || document.activeElement === field.value || (isMac && ctrlKey && isTyping)) {
		return;
	}
	event.preventDefault();
	field.value?.focus({ preventScroll: true });
	field.value?.select();
}
onMounted(() => window.addEventListener("keydown", onShortcut));
onBeforeUnmount(() => window.removeEventListener("keydown", onShortcut));
</script>

<template>
	<div class="find-in-diff" role="search">
		<input
			ref="field"
			v-model="text"
			class="navigator-search"
			type="search"
			aria-label="Find in this diff"
			placeholder="Find in this diff"
			enterkeyhint="search"
			@keydown.enter.prevent="go"
		/>
		<p role="status">{{ status }}</p>
	</div>
</template>

<style>
.find-in-diff {
	display: flex;
	flex: 1 1 14rem;
	align-items: center;
	gap: var(--ui--spacing--sm);
	min-inline-size: 0;
}

.find-in-diff > input {
	flex: 1 1 8rem;
	min-inline-size: 0;
	max-inline-size: 22rem;
}

.find-in-diff > p {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}
</style>
