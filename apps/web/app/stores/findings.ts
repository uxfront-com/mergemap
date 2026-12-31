import { defineStore } from "pinia";
import { computed, shallowRef, watch } from "vue";

import type { Notes, Review } from "../review/provider";
import { useReviewProvider, useReviewStore } from "./review";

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
				const { notes } = await provider.work.read(opened, opened.full.comparison.id);
				if (review.value === opened) {
					read.value = { review: opened, notes };
				}
			} else {
				read.value = undefined;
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
		const notes = await provider.work.setResolved(on, evidenceId, isResolved);
		if (review.value === on) {
			read.value = { review: on, notes };
		}
	}

	return {
		isRead: computed(() => current.value !== undefined),
		canResolve: provider.resolvesFindings,
		resolved,
		open,
		setResolved,
	};
});
