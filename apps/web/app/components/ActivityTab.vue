<script setup lang="ts">
import type { Anchor } from "@mergemap/contracts";
import { computed, onMounted, shallowRef } from "vue";
import { RouterLink } from "vue-router";

import { activityOf } from "../review/activity";
import type { ActivityEntry } from "../review/activity";
import { reviewNames } from "../review/map-text";
import { lineText } from "../review/places";
import type { Notes, Review } from "../review/provider";
import { decisionWords, shortRevision, timeText } from "../review/words";
import { useReviewProvider } from "../stores/review";
import { useSelectionStore } from "../stores/selection";
import { useSyncStore } from "../stores/sync";
import type { Standing } from "../stores/sync";
import { useWorkStore } from "../stores/work";
import CheckResult from "./CheckResult.vue";
import SyncStatus from "./SyncStatus.vue";

/** One review for as long as this is mounted, so the page keys it by its snapshot. */
const { review } = defineProps<{ review: Review }>();
const provider = useReviewProvider();
const selection = useSelectionStore();
const sync = useSyncStore();
const open = useWorkStore();

/** The notes of every comparison, since a comment on a commit is kept with that commit. */
const read = shallowRef<Array<Notes>>();
const notes = computed(() => (review.opensCommits ? read.value : [open.notes]));
const comparisonIds = [
	review.full.comparison.id,
	...(review.commits ?? []).map(({ comparisonId }) => comparisonId),
];
onMounted(async () => {
	if (!review.opensCommits) {
		return;
	}
	const work = await Promise.all(
		comparisonIds.map((comparisonId) => provider.work.read(review, comparisonId)),
	);
	read.value = work.map((saved) => saved.notes);
});

const entries = computed(
	() =>
		notes.value &&
		activityOf(notes.value, review.checks).map((entry) => ({ entry, standing: standingOf(entry) })),
);
function standingOf(entry: ActivityEntry): Standing | undefined {
	return entry.kind === "comment"
		? sync.ofComment(entry.comment.id)
		: entry.kind === "decision"
			? sync.ofDecision(true)
			: undefined;
}

const names = computed(() => reviewNames(review));
const placeText = (anchor: Anchor): string =>
	[names.value.get(anchor.fileId) ?? anchor.fileId, lineText(anchor)].filter(Boolean).join(", ");
/** Where a comment is, at the comparison it was written on. */
const linkTo = ({ comparisonId, fileId, target }: Anchor) =>
	selection.linkTo("review-changes", {
		comparisonId,
		fileId,
		anchorId: undefined,
		line: target.kind === "lines" ? { side: target.side, number: target.startLine } : undefined,
	});
</script>

<template>
	<p v-if="entries === undefined" role="status">Opening the activity…</p>
	<p v-else-if="entries.length === 0">
		Nothing has happened here yet. Comments, decisions and finished checks show here.
	</p>
	<ul v-else class="rows" aria-label="Activity">
		<li v-for="{ entry, standing } in entries" :key="entry.id" class="row">
			<template v-if="entry.kind === 'comment'">
				<h3>
					You commented on
					<RouterLink class="line-link" :to="linkTo(entry.comment.anchor)">
						{{ placeText(entry.comment.anchor) }}
					</RouterLink>
				</h3>
				<p class="row-text">{{ entry.comment.body }}</p>
			</template>
			<template v-else-if="entry.kind === 'decision'">
				<h3>
					{{ decisionWords[entry.decision.kind] }} at
					<code>{{ shortRevision(entry.decision.head) }}</code>
				</h3>
				<p v-if="entry.decision.body" class="row-text">{{ entry.decision.body }}</p>
			</template>
			<template v-else>
				<h3>{{ entry.check.name }}</h3>
				<CheckResult :result="entry.check.result" />
			</template>
			<SyncStatus v-if="standing" :standing="standing" />
			<p class="row-meta">
				<time :datetime="entry.at">{{ timeText(entry.at) }}</time>
				<template v-if="entry.kind === 'check'">
					· Tested <code>{{ shortRevision(entry.check.revision) }}</code>
				</template>
			</p>
		</li>
	</ul>
</template>
