<script setup lang="ts">
import { ArrowUpRight } from "@lucide/vue";
import { computed } from "vue";
import { RouterLink } from "vue-router";

import type { Review } from "../review/provider";
import { shortRevision, timeText } from "../review/words";
import { useSelectionStore } from "../stores/selection";

const { review } = defineProps<{ review: Review }>();
const selection = useSelectionStore();

const openId = computed(() => review.manifest.comparison.id);
const commitsUrl = computed(() => review.pullRequest?.commitsUrl);
/** A commit's own changes. What's open now may not be in it, so nothing of it goes along. */
const linkTo = (comparisonId: string) =>
	selection.linkTo("review-changes", {
		comparisonId,
		areaId: undefined,
		fileId: undefined,
		line: undefined,
		pathId: undefined,
		patternId: undefined,
		anchorId: undefined,
		scope: "file",
		view: "tree",
	});
</script>

<template>
	<p v-if="review.commits === null && review.pullRequest && !review.opensCommits">
		Mergemap couldn't read this pull request's commits.
	</p>
	<template v-else-if="review.commits === null">
		<p>This review has only the combined patch, so its commits can't be opened one by one.</p>
		<p v-if="commitsUrl">
			<a class="line-link" :href="commitsUrl">
				See the commits on the pull request's page
				<ArrowUpRight :size="14" aria-hidden="true" />
			</a>
		</p>
	</template>
	<p v-else-if="review.commits.length === 0">This pull request has no commits.</p>
	<ol v-else class="rows" aria-label="Commits">
		<li v-for="commit in review.commits" :key="commit.id" class="row">
			<h3 v-if="!review.opensCommits">{{ commit.title || shortRevision(commit.id) }}</h3>
			<RouterLink
				v-else
				class="line-link commit-title"
				:to="linkTo(commit.comparisonId)"
				:aria-current="commit.comparisonId === openId ? 'true' : undefined"
			>
				{{ commit.title || shortRevision(commit.id) }}
			</RouterLink>
			<p class="row-meta">
				<code>{{ shortRevision(commit.id) }}</code> by {{ commit.author }} ·
				<time :datetime="commit.committedAt">{{ timeText(commit.committedAt) }}</time>
				<template v-if="commit.comparisonId === openId"> · Open now</template>
			</p>
		</li>
	</ol>
</template>

<style>
.commit-title {
	justify-self: start;
	font-weight: 500;
}
</style>
