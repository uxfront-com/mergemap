import type { EarlierWork } from "@mergemap/review";
import { defineStore } from "pinia";
import { computed, shallowRef, watch } from "vue";

import { isReadOnly } from "../review/opened";
import type { Review } from "../review/provider";
import { useFindingsStore } from "./findings";
import { useReviewProvider, useReviewStore } from "./review";
import { useWorkStore } from "./work";

type Read =
	| { status: "loading" | "failed" }
	/** Nothing, when the host doesn't say or answered about another comparison. */
	| { status: "ready"; work?: EarlierWork };

/** Only a latest comparison with another one before it has earlier work. */
const hasEarlier = (review: Review): boolean =>
	!isReadOnly(review) && (review.history?.comparisons.length ?? 0) > 1;

/**
 * What the reviewer did before the open review moved on to its latest comparison. It's asked for
 * after the review opens, so its failure stops nothing else.
 */
export const useEarlierStore = defineStore("earlier", () => {
	const provider = useReviewProvider();
	const reviews = useReviewStore();
	const work = useWorkStore();
	const findings = useFindingsStore();
	const review = computed(() =>
		reviews.state.status === "ready" ? reviews.state.review : undefined,
	);

	const read = shallowRef<{ review: Review } & Read>();
	const current = computed(() => (read.value?.review === review.value ? read.value : undefined));
	const answer = computed(() =>
		current.value?.status === "ready" ? current.value.work : undefined,
	);

	async function ask(): Promise<void> {
		const on = review.value;
		if (on === undefined || provider.earlier === undefined || !hasEarlier(on)) {
			read.value = undefined;
			return;
		}
		read.value = { review: on, status: "loading" };
		let next: Read;
		try {
			const given = await provider.earlier(on);
			const isOfOpen = given?.comparisonId === on.manifest.comparison.id;
			next = { status: "ready", ...(isOfOpen && { work: given }) };
		} catch (error) {
			// oxlint-disable-next-line no-console -- the sentence on the page doesn't say why, and nothing else would.
			console.error("The work on the earlier comparisons couldn't be read.", error);
			next = { status: "failed" };
		}
		if (read.value?.review === on) {
			read.value = { review: on, ...next };
		}
	}

	/**
	 * The files that were marked and the findings that were resolved since the review opened. Each is
	 * done, also when that's taken back.
	 */
	const done = shallowRef<ReadonlySet<string>>(new Set());
	watch(
		review,
		() => {
			done.value = new Set();
			void ask();
		},
		{ immediate: true, flush: "sync" },
	);
	watch(
		[() => work.marked, () => findings.resolved],
		([marked, resolved]) => {
			done.value = new Set([...done.value, ...marked, ...resolved]);
		},
		{ flush: "sync" },
	);

	const reopened = computed(
		() =>
			answer.value?.reopened.filter(
				({ fileId }) => fileId === undefined || !done.value.has(fileId),
			) ?? [],
	);
	const resolved = computed(
		() => new Map(answer.value?.resolved.map(({ evidenceId, on }) => [evidenceId, on])),
	);
	const rechecked = computed(
		() => new Map(answer.value?.rechecked.map((finding) => [finding.evidenceId, finding])),
	);

	return {
		isLoading: computed(() => current.value?.status === "loading"),
		hasFailed: computed(() => current.value?.status === "failed"),
		retry: ask,
		reopened,
		hasWithheld: computed(() => answer.value?.hasWithheld === true),
		unread: computed(() => answer.value?.unread ?? []),
		comments: computed(() => answer.value?.comments ?? []),
		findings: computed(() => answer.value?.findings ?? []),
		/** Where a finding that is open here was resolved before, and not since. */
		resolvedOn: (id: string) => (done.value.has(id) ? undefined : resolved.value.get(id)),
		/** What a check says now that it didn't when its finding was resolved. */
		recheckOf: (id: string) => (done.value.has(id) ? undefined : rechecked.value.get(id)),
		/** The last decision on an earlier comparison, until there is one on this one. */
		decision: computed(() =>
			work.notes.decision === undefined ? answer.value?.decision : undefined,
		),
	};
});
