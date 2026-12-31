<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";

import type { Review } from "../review/provider";
import { resultWords, shortRevision, timeText } from "../review/words";
import { useSelectionStore } from "../stores/selection";
import CheckResult from "./CheckResult.vue";

const { review } = defineProps<{ review: Review }>();
const selection = useSelectionStore();

/** What needs a look first comes first. */
const order: Array<keyof typeof resultWords> = [
	"failed",
	"warning",
	"cancelled",
	"pending",
	"skipped",
	"passed",
];
const checks = computed(() =>
	order.flatMap((result) => (review.checks ?? []).filter((check) => check.result === result)),
);
const summary = computed(() =>
	order
		.flatMap((result) => {
			const { length } = checks.value.filter((check) => check.result === result);
			return length === 0 ? [] : [`${length} ${resultWords[result].toLowerCase()}`];
		})
		.join(", "),
);
const findingsOf = (evidenceIds: Array<string>) =>
	review.evidence.filter(({ id }) => evidenceIds.includes(id));
</script>

<template>
	<p v-if="checks.length === 0 && review.pullRequest === undefined">
		This comparison has no pull request here, so Mergemap doesn't know its checks.
	</p>
	<p v-else-if="review.checks === null">Mergemap can't read this pull request's checks yet.</p>
	<p v-else-if="checks.length === 0">No check has run on this review.</p>
	<template v-else>
		<p class="list-summary">{{ summary }}</p>
		<ul class="rows" aria-label="Checks">
			<li v-for="check in checks" :key="check.id" class="row">
				<h3>{{ check.name }}</h3>
				<CheckResult :result="check.result" />
				<p class="row-meta">
					<template v-if="check.revision === review.full.comparison.head">
						Tested the head, <code>{{ shortRevision(check.revision) }}</code>
					</template>
					<strong v-else>
						Tested <code>{{ shortRevision(check.revision) }}</code>, which is not the head
					</strong>
					<template v-if="check.completedAt">
						· <time :datetime="check.completedAt">{{ timeText(check.completedAt) }}</time>
					</template>
				</p>
				<p v-if="check.output" class="row-text">{{ check.output }}</p>
				<p v-for="finding in findingsOf(check.evidenceIds)" :key="finding.id">
					Finding:
					<RouterLink
						class="line-link"
						:to="selection.linkTo('findings', { anchorId: finding.id, fileId: undefined })"
					>
						{{ finding.summary }}
					</RouterLink>
				</p>
			</li>
		</ul>
	</template>
</template>
