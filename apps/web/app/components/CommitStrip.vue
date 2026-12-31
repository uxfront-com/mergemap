<script setup lang="ts">
import { GitCommitHorizontal } from "@lucide/vue";
import { computed } from "vue";
import { RouterLink } from "vue-router";

import { commitPlace } from "../review/commit-place";
import type { Review } from "../review/provider";
import { findFile } from "../review/selection";
import { shortRevision } from "../review/words";
import { useSelectionStore } from "../stores/selection";

/** Says which commit is open, on every tab, and leads back to the whole pull request. */
const { review } = defineProps<{ review: Review }>();
const selection = useSelectionStore();

const commit = computed(() => {
	const { id, head } = review.manifest.comparison;
	const open = review.commits?.find(({ comparisonId }) => comparisonId === id);
	return {
		count: open === undefined ? "Commit" : `Commit ${commitPlace(review)}`,
		title: open?.title || shortRevision(head),
	};
});
/** Whether the open tab shows something of the whole pull request, whatever commit is open. */
const coversWhole = computed(
	() => !["review-changes", "commits"].includes(selection.address.tab ?? ""),
);
const allChanges = computed(() => {
	const { fileId } = selection.address.selection;
	const isKept = fileId !== undefined && findFile(review.full, fileId) !== undefined;
	return selection.linkTo(selection.address.tab ?? "overview", {
		comparisonId: review.full.comparison.id,
		...(!isKept && { fileId: undefined }),
	});
});
</script>

<template>
	<section class="commit-strip" aria-label="Open commit">
		<GitCommitHorizontal :size="16" aria-hidden="true" />
		<p>{{ commit.count }}: <strong>{{ commit.title }}</strong></p>
		<RouterLink class="line-link" :to="allChanges">All changes</RouterLink>
		<p v-if="coversWhole" class="commit-strip-scope">
			Findings, Checks and Activity cover the whole pull request.
		</p>
	</section>
</template>

<style>
.commit-strip {
	display: flex;
	flex-shrink: 0;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 var(--ui--spacing--md);
	padding: var(--ui--spacing--sm) var(--inset);
	border-block-end: 1px solid var(--ui--base--line);
	background: var(--ui--base--raised);
	overflow-wrap: anywhere;
}

.commit-strip > svg {
	flex-shrink: 0;
	color: var(--ui--base--muted);
}

.commit-strip > p:first-of-type {
	flex: 0 1 auto;
	min-inline-size: 0;
}

.commit-strip strong {
	font-weight: 650;
}

.commit-strip-scope {
	margin-inline-start: auto;
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

@media (max-width: 56rem) {
	.commit-strip > p:first-of-type {
		flex: 1;
	}

	.commit-strip-scope {
		flex-basis: 100%;
		margin-inline-start: 0;
	}
}
</style>
