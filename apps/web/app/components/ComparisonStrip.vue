<script setup lang="ts">
import { ChevronDown, History } from "@lucide/vue";
import { UiButton } from "@mergemap/ui";
import { computed, ref, useTemplateRef, watch } from "vue";
import { RouterLink } from "vue-router";

import { comparisonWords, inLatest } from "../review/comparisons";
import { summaryText } from "../review/earlier";
import { isReadOnly } from "../review/opened";
import type { Review } from "../review/provider";
import type { SelectedFile } from "../review/selection";
import { shortRevision } from "../review/words";
import { useEarlierStore } from "../stores/earlier";
import { useSelectionStore } from "../stores/selection";
import EarlierPanel from "./EarlierPanel.vue";

/** Names the open comparison on every tab, and leads to the others the review had. */
const { review, file } = defineProps<{
	review: Review;
	/** The file the reader has open, to go on with in the latest comparison. */
	file?: SelectedFile;
}>();
const emit = defineEmits<{
	/** A link of the earlier work was followed, which closes the list that had the focus. */
	followed: [];
}>();
const selection = useSelectionStore();
const earlier = useEarlierStore();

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

/** What was done before the review moved on. Nothing on an earlier comparison, or with none of it. */
const summary = computed(() => summaryText(earlier));
const isOpen = ref(false);
watch(
	() => review,
	() => (isOpen.value = false),
);
const strip = useTemplateRef("strip");
/** Its button goes away while the answer is on its way, so the focus stays on the strip. */
function tryAgain(): void {
	strip.value?.focus();
	void earlier.retry();
}
function follow(): void {
	isOpen.value = false;
	emit("followed");
}
</script>

<template>
	<section
		v-if="words"
		ref="strip"
		class="comparison-strip"
		aria-label="Open comparison"
		tabindex="-1"
	>
		<History :size="16" aria-hidden="true" />
		<!-- The page names it again as the focus goes to what a link opened. -->
		<p id="open-comparison">
			<strong>{{ words.title }}</strong> from <code>{{ range[0] }}</code> to
			<code>{{ range[1] }}</code>
		</p>
		<ul
			v-if="links.length > 0 || summary || earlier.isLoading || earlier.hasFailed"
			class="comparison-links"
		>
			<li v-if="summary">
				<button
					type="button"
					class="text-button earlier-toggle"
					:aria-expanded="isOpen"
					aria-controls="earlier-work"
					@click="isOpen = !isOpen"
				>
					{{ summary }}
					<ChevronDown :size="16" aria-hidden="true" />
				</button>
			</li>
			<li v-else-if="earlier.isLoading" class="earlier-loading" role="status">
				Looking for your earlier work…
			</li>
			<li v-else-if="earlier.hasFailed" class="earlier-failed" role="alert">
				Your earlier work couldn't be read.
				<UiButton label="Try again" variant="quiet" @click="tryAgain" />
			</li>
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
		<EarlierPanel v-if="summary && isOpen" id="earlier-work" :review="review" @followed="follow" />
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

.comparison-links .earlier-toggle {
	color: var(--ui--severity--warning);
	font-size: inherit;
	font-weight: 650;
	overflow-wrap: anywhere;
}

.earlier-toggle > svg {
	flex-shrink: 0;
}

.earlier-toggle[aria-expanded="true"] > svg {
	transform: rotate(180deg);
}

.earlier-failed {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 var(--ui--spacing--sm);
}

/* It keeps the room of the button at once, and shows only when the answer takes a while. */
.earlier-loading {
	display: flex;
	align-items: center;
	min-block-size: 1.75rem;
	color: var(--ui--base--muted);
	animation: earlier-loading 0s 400ms both;
}

@media (pointer: coarse) {
	.earlier-loading {
		min-block-size: 2.75rem;
	}
}

@keyframes earlier-loading {
	from {
		visibility: hidden;
	}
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
