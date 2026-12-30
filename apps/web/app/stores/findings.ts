import type { MarkScope } from "@mergemap/review";
import { defineStore } from "pinia";
import { computed, shallowRef, watch } from "vue";

import type { Notes, Review } from "../review/provider";
import { useReviewProvider, useReviewStore } from "./review";

/** Whose notes hold a review's findings: those on the whole pull request, whatever is open. */
const scopeOf = ({ scope, full }: Review): MarkScope => ({
	...scope,
	comparisonId: full.comparison.id,
});

/** Which findings the reviewer resolved. A finding has one status, at every commit. */
export const useFindingsStore = defineStore("findings", () => {
	const provider = useReviewProvider();
	const reviews = useReviewStore();
	const review = computed(() =>
		reviews.state.status === "ready" ? reviews.state.review : undefined,
	);
	const read = shallowRef<{ review: Review; notes: Notes }>();

	watch(
		review,
		async (opened) => {
			if (opened !== undefined) {
				const notes = await provider.notes.read(scopeOf(opened));
				if (review.value === opened) {
					read.value = { review: opened, notes };
				}
			}
		},
		{ immediate: true },
	);

	const current = computed(() => (read.value?.review === review.value ? read.value : undefined));
	const resolved = computed(
		() => new Set(current.value?.notes.resolvedFindings?.map(({ evidenceId }) => evidenceId)),
	);
	const open = computed(
		() => review.value?.evidence.filter(({ id }) => !resolved.value.has(id)) ?? [],
	);

	/** Resolves a finding, or opens it again. */
	async function setResolved(evidenceId: string, isResolved: boolean): Promise<void> {
		const on = review.value;
		if (on === undefined) {
			throw new Error("No review is open.");
		}
		const notes = await provider.notes.update(scopeOf(on), (saved) => {
			const others = (saved.resolvedFindings ?? []).filter(
				(finding) => finding.evidenceId !== evidenceId,
			);
			const added = isResolved ? [{ evidenceId, at: new Date().toISOString() }] : [];
			return { ...saved, resolvedFindings: [...others, ...added] };
		});
		if (review.value === on) {
			read.value = { review: on, notes };
		}
	}

	return { isRead: computed(() => current.value !== undefined), resolved, open, setResolved };
});
