import { defineStore } from "pinia";
import { computed, shallowRef, watch } from "vue";

import { NotSavedError } from "../review/provider";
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
	/** How many times the notes here changed, which tells an older read from a newer one. */
	let changes = 0;
	/** Keeps the notes, unless another review has opened since. */
	function keep(on: Review, notes: Notes): void {
		if (review.value === on) {
			changes += 1;
			read.value = { review: on, notes };
		}
	}
	const notesOf = async (on: Review): Promise<Notes> =>
		(await provider.work.read(on, on.full.comparison.id)).notes;

	watch(
		review,
		async (opened) => {
			if (opened !== undefined) {
				keep(opened, await notesOf(opened));
			} else {
				read.value = undefined;
			}
		},
		{ immediate: true },
	);

	// The service's answers change a status too, like one that refuses it.
	watch(
		() => provider.sync?.items.value,
		async () => {
			const on = read.value?.review;
			let before: number | undefined;
			while (on !== undefined && review.value === on && before !== changes) {
				before = changes;
				const notes = await notesOf(on).catch(() => undefined);
				if (notes !== undefined && before === changes) {
					read.value = { review: on, notes };
				}
			}
		},
	);

	const current = computed(() => (read.value?.review === review.value ? read.value : undefined));
	const resolved = computed(
		() => new Set(current.value?.notes.resolvedFindings?.map(({ evidenceId }) => evidenceId)),
	);
	const open = computed(
		() => review.value?.evidence.filter(({ id }) => !resolved.value.has(id)) ?? [],
	);

	/** Resolves a finding, or opens it again. The provider's `problem` says why one wasn't saved. */
	async function setResolved(evidenceId: string, isResolved: boolean): Promise<void> {
		const on = review.value;
		if (on === undefined) {
			throw new Error("No review is open.");
		}
		if (!reviews.mayWrite(on)) {
			return;
		}
		try {
			keep(on, await provider.work.setResolved(on, evidenceId, isResolved));
		} catch (error) {
			if (!(error instanceof NotSavedError)) {
				throw error;
			}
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
