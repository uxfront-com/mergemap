<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";

import type { Selection } from "../review/address";
import { commitText, outdatedText, reasonText, unreadText, withheldText } from "../review/earlier";
import { lineText } from "../review/places";
import type { Review } from "../review/provider";
import { pathOf } from "../review/selection";
import { useEarlierStore } from "../stores/earlier";
import { useSelectionStore } from "../stores/selection";
import OriginalCode from "./OriginalCode.vue";

/** What the reviewer did before the review moved on, and has to look at again. */
const { review } = defineProps<{ review: Review }>();
/** A link of the list was followed, so what it opened takes its place. */
const emit = defineEmits<{ followed: [] }>();

const earlier = useEarlierStore();
const selection = useSelectionStore();

const paths = computed(
	() => new Map(review.manifest.files.map((file) => [file.fileId, pathOf(file)])),
);
const linkTo = (change: Partial<Selection>) =>
	selection.linkTo("review-changes", { line: undefined, anchorId: undefined, ...change });

const reopened = computed(() =>
	earlier.reopened.flatMap((file) =>
		file.fileId === undefined
			? []
			: [
					{
						file,
						label: paths.value.get(file.fileId) ?? file.path,
						to: linkTo({ fileId: file.fileId }),
					},
				],
	),
);
const gone = computed(() => earlier.reopened.filter(({ fileId }) => fileId === undefined));
const outdated = computed(() =>
	earlier.comments.flatMap((comment) => {
		if (comment.now !== undefined) {
			return [];
		}
		const { fileId, on, path } = comment;
		const { anchor } = comment.comment;
		const line = lineText(anchor);
		const before =
			path === undefined
				? undefined
				: { comparisonId: on.comparisonId, fileId: anchor.fileId, line: undefined };
		const to = fileId === undefined ? before : { fileId };
		return [
			{
				comment,
				place: [path ?? "A file that can't be read any more", ...(line ? [line] : [])].join(", "),
				link: to && {
					to: linkTo(to),
					label:
						fileId === undefined
							? `Open the file on ${commitText(on)}`
							: "Open the file as it is now",
				},
			},
		];
	}),
);
</script>

<template>
	<!-- It scrolls, so the arrow keys have to reach it also where it has no link. -->
	<div class="earlier-panel" role="region" aria-label="Your earlier work" tabindex="0">
		<section v-if="reopened.length > 0" aria-labelledby="earlier-reopened">
			<h2 id="earlier-reopened">Reopened files</h2>
			<ul class="rows">
				<li v-for="{ file, label, to } in reopened" :key="file.fileId" class="earlier-row">
					<RouterLink class="line-link" :to="to" @click="emit('followed')">{{ label }}</RouterLink>
					<p>{{ reasonText(file) }}</p>
					<p class="row-meta">Reviewed on <code>{{ commitText(file.on) }}</code></p>
				</li>
			</ul>
		</section>
		<section v-if="gone.length > 0" aria-labelledby="earlier-gone">
			<h2 id="earlier-gone">No longer under this path</h2>
			<ul class="rows">
				<li v-for="file in gone" :key="file.path" class="earlier-row">
					<p>{{ file.path }}</p>
					<p>{{ reasonText(file) }}</p>
					<p class="row-meta">Reviewed on <code>{{ commitText(file.on) }}</code></p>
				</li>
			</ul>
		</section>
		<section v-if="outdated.length > 0" aria-labelledby="earlier-outdated">
			<h2 id="earlier-outdated">Outdated comments</h2>
			<ul class="rows">
				<li
					v-for="{ comment, place, link } in outdated"
					:key="comment.comment.id"
					class="earlier-row"
				>
					<p>{{ place }}</p>
					<p class="row-text">{{ comment.comment.body }}</p>
					<OriginalCode v-if="comment.code" :lines="comment.code" />
					<p class="row-meta">
						Written on <code>{{ commitText(comment.on) }}</code>. {{ outdatedText(comment) }}
					</p>
					<RouterLink v-if="link" class="line-link" :to="link.to" @click="emit('followed')">
						{{ link.label }}
					</RouterLink>
				</li>
			</ul>
		</section>
		<p v-if="earlier.hasWithheld">{{ withheldText }}</p>
		<p v-for="on in earlier.unread" :key="on.comparisonId">{{ unreadText(on) }}</p>
	</div>
</template>

<style>
/* The reader keeps its room under a long list. */
.earlier-panel {
	display: grid;
	grid-column: 1 / -1;
	gap: var(--ui--spacing--lg);
	max-block-size: 50vh;
	margin-block-start: var(--ui--spacing--sm);
	padding-block: var(--ui--spacing--sm);
	overflow-y: auto;
}

.earlier-panel section {
	display: grid;
	gap: var(--ui--spacing--sm);
	min-inline-size: 0;
}

.earlier-panel h2 {
	font-size: var(--ui--typography--body);
}

.earlier-row {
	display: grid;
	justify-items: start;
	gap: 0;
	padding-block: var(--ui--spacing--sm);
}

.earlier-row > .original-code {
	max-inline-size: 80ch;
}
</style>
