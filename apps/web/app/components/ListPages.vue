<script setup lang="ts">
import { ChevronLeft, ChevronRight } from "@lucide/vue";
import { UiButton } from "@mergemap/ui";
import { computed, nextTick, useTemplateRef } from "vue";

import { PAGE_ROWS } from "../review/row-window";
import type { RowSpan } from "../review/row-window";
import { useListsStore } from "../stores/lists";

/** Opens a long list a page at a time, for whoever can't use one that draws its rows as it scrolls. */
const { span, count, isTooTall } = defineProps<{
	/** What the list goes by, after “Pages of”. */
	name: string;
	/** What its rows are called, like “Lines”. */
	rows: string;
	/** The rows of the open page. */
	span: RowSpan;
	count: number;
	/** Whether a browser couldn't show the list whole, so it has pages whatever the setting. */
	isTooTall: boolean;
}>();
const emit = defineEmits<{
	/** Opens the page with this row. */
	turn: [index: number];
}>();

const lists = useListsStore();
const isPaged = computed(() => lists.showsPages || isTooTall);
const isFirst = computed(() => span.from === 0);
const isLast = computed(() => span.to === count);

const pages = useTemplateRef("pages");
/** A button at the last page it can turn to loses the focus, so the other one takes it. */
async function turn(by: 1 | -1): Promise<void> {
	emit("turn", span.from + by * PAGE_ROWS);
	await nextTick();
	if (by === 1 ? isLast.value : isFirst.value) {
		pages.value?.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
	}
}
</script>

<template>
	<div class="list-pages">
		<p v-if="isTooTall">Too long to show whole</p>
		<UiButton
			v-else
			label="Show in pages"
			:pressed="lists.showsPages"
			@click="lists.showPages(!lists.showsPages)"
		/>
		<nav v-if="isPaged" ref="pages" :aria-label="`Pages of ${name}`">
			<UiButton
				label="Previous page"
				title="Previous page"
				variant="quiet"
				icon-only
				:disabled="isFirst"
				@click="turn(-1)"
			>
				<template #icon><ChevronLeft :size="16" /></template>
			</UiButton>
			<UiButton
				label="Next page"
				title="Next page"
				variant="quiet"
				icon-only
				:disabled="isLast"
				@click="turn(1)"
			>
				<template #icon><ChevronRight :size="16" /></template>
			</UiButton>
			<p role="status">
				{{ rows }} {{ (span.from + 1).toLocaleString("en") }} to
				{{ span.to.toLocaleString("en") }} of {{ count.toLocaleString("en") }}
			</p>
		</nav>
	</div>
</template>

<style>
.list-pages,
.list-pages > nav {
	display: flex;
	align-items: center;
	gap: var(--ui--spacing--xs) var(--ui--spacing--sm);
	min-inline-size: 0;
}

.list-pages {
	flex-wrap: wrap;
}

/* Beside the button even in the navigator, where its words take two lines. */
.list-pages > nav {
	flex: 1 1 11rem;
}

.list-pages .ui-button {
	flex-shrink: 0;
}

.list-pages p {
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
	line-height: 1.25;
}
</style>
