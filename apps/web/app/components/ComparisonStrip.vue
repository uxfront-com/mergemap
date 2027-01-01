<script setup lang="ts">
import { History } from "@lucide/vue";
import { computed } from "vue";
import { RouterLink } from "vue-router";

import { comparisonWords, inLatest } from "../review/comparisons";
import { isReadOnly } from "../review/opened";
import type { Review } from "../review/provider";
import type { SelectedFile } from "../review/selection";
import { shortRevision } from "../review/words";
import { useSelectionStore } from "../stores/selection";

/** Names the open comparison on every tab, and leads to the others the review had. */
const { review, file } = defineProps<{
	review: Review;
	/** The file the reader has open, to go on with in the latest comparison. */
	file?: SelectedFile;
}>();
const selection = useSelectionStore();

const words = computed(() => comparisonWords(review));
const range = computed(() => {
	const { base, head } = review.manifest.comparison;
	return [base, head].map(shortRevision);
});
const links = computed(
	() =>
		words.value?.links.map(({ label, to, change }) => ({
			label,
			// The tab stays, except for changes, which only one tab shows.
			to: selection.linkTo(
				to === "since" ? "review-changes" : (selection.address.tab ?? "overview"),
				change,
			),
		})) ?? [],
);
const followed = computed(() =>
	file !== undefined && isReadOnly(review) ? inLatest(review, file.fileId) : undefined,
);
</script>

<template>
	<section v-if="words" class="comparison-strip" aria-label="Open comparison">
		<History :size="16" aria-hidden="true" />
		<!-- The page names it again as the focus goes to what a link opened. -->
		<p id="open-comparison">
			<strong>{{ words.title }}</strong> from <code>{{ range[0] }}</code> to
			<code>{{ range[1] }}</code>
		</p>
		<ul v-if="links.length > 0" class="comparison-links">
			<li v-for="{ label, to } in links" :key="label">
				<RouterLink class="line-link" :to="to">{{ label }}</RouterLink>
			</li>
		</ul>
		<div
			v-if="words.notes.length > 0 || followed"
			class="comparison-notes"
			:class="{ 'has-newer-head': review.newerHead !== undefined }"
		>
			<p v-for="note in words.notes" :key="note">{{ note }}</p>
			<template v-if="followed">
				<p v-if="'note' in followed">{{ followed.note }}</p>
				<RouterLink
					v-else
					class="line-link"
					:to="selection.linkTo('review-changes', followed.change)"
				>
					Open this file in the latest comparison
				</RouterLink>
			</template>
		</div>
	</section>
</template>

<style>
.comparison-strip {
	display: grid;
	flex-shrink: 0;
	grid-template-columns: auto auto minmax(0, 1fr);
	align-items: center;
	gap: 0 var(--ui--spacing--md);
	padding: var(--ui--spacing--sm) var(--inset);
	border-block-end: 1px solid var(--ui--base--line);
	background: var(--ui--base--raised);
	overflow-wrap: anywhere;
}

.comparison-strip > svg {
	color: var(--ui--base--muted);
}

/* Tall enough to hit beside the next one. A finger gets more, as on every line of its own. */
.comparison-strip .line-link {
	display: inline-flex;
	align-items: center;
	min-block-size: 1.5rem;
}

.comparison-strip strong {
	font-weight: 650;
}

.comparison-links,
.comparison-notes {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 var(--ui--spacing--lg);
	margin: 0;
	padding: 0;
	list-style: none;
}

.comparison-notes {
	grid-column: 2 / -1;
	color: var(--ui--base--muted);
	font-size: var(--ui--typography--small);
}

/* The note on a newer head comes first. It stands out, since all that's shown may be out of date. */
.comparison-notes.has-newer-head > p:first-child {
	flex-basis: 100%;
	color: var(--ui--base--text);
}

/* With no links, what's said goes beside the name and the strip is one line. */
#open-comparison + .comparison-notes {
	grid-column: 3;
}

@media (max-width: 56rem) {
	.comparison-strip {
		grid-template-columns: auto minmax(0, 1fr);
	}

	.comparison-links,
	#open-comparison + .comparison-notes {
		grid-column: 2;
	}
}
</style>
