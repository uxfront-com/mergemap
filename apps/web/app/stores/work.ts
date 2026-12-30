import type { ReviewMark } from "@mergemap/contracts";
import { behaviorDigest, isActive } from "@mergemap/review";
import type { BatchResult } from "@mergemap/review";
import { defineStore } from "pinia";
import { computed, shallowRef, watch } from "vue";

import { behaviorAround } from "../review/behavior";
import type { GroupPreview } from "../review/groups";
import { NotSavedError } from "../review/provider";
import type { Notes, Place, Review } from "../review/provider";
import { pathOf } from "../review/selection";
import { useReviewProvider, useReviewStore } from "./review";

export { isSamePlace } from "../review/notes";

export type Comment = Notes["comments"][number];
export type Decision = NonNullable<Notes["decision"]>;

/** Whether an action was saved. The provider's `problem` says why one wasn't. */
async function isSaved(action: Promise<unknown>): Promise<boolean> {
	try {
		await action;
		return true;
	} catch (error) {
		if (error instanceof NotSavedError) {
			return false;
		}
		throw error;
	}
}

/** The reviewer's own work on the open review: marks, comments, drafts and the decision. */
export const useWorkStore = defineStore("work", () => {
	const provider = useReviewProvider();
	const reviews = useReviewStore();
	const review = computed(() =>
		reviews.state.status === "ready" ? reviews.state.review : undefined,
	);

	const read = shallowRef<{ review: Review; marks: Array<ReviewMark>; notes: Notes }>();
	/** The work, once it's read. It's the open review's, and never that of the one before. */
	const work = computed(() => (read.value?.review === review.value ? read.value : undefined));
	const marks = computed(() => work.value?.marks ?? []);
	const notes = computed((): Notes => work.value?.notes ?? { comments: [], drafts: [] });
	const marked = computed(() => new Set(marks.value.filter(isActive).map(({ fileId }) => fileId)));

	/** Keeps a part of the work, unless another review has opened since. */
	function keep(on: Review, part: Partial<{ marks: Array<ReviewMark>; notes: Notes }>): void {
		if (read.value?.review === on) {
			read.value = { ...read.value, ...part };
		}
	}

	watch(
		review,
		async (opened) => {
			if (opened !== undefined) {
				const saved = await provider.work.read(opened);
				if (review.value === opened) {
					read.value = { review: opened, ...saved };
				}
			}
		},
		{ immediate: true },
	);

	/** The review an action is on. No screen offers one before a review opens. */
	function opened(): Review {
		if (review.value === undefined) {
			throw new Error("No review is open.");
		}
		return review.value;
	}

	/** Runs one change of the marks after another, so two quick clicks each see the one before. */
	let last: Promise<unknown> = Promise.resolve();
	function changeMarks<T extends { marks: Array<ReviewMark> }>(
		change: (on: Review) => Promise<T>,
	): Promise<T> {
		const on = opened();
		const next = last.then(async () => {
			const result = await change(on);
			keep(on, { marks: result.marks });
			return result;
		});
		last = next.catch(() => undefined);
		return next;
	}

	async function markOn(on: Review, fileId: string): Promise<Array<ReviewMark>> {
		const file = on.manifest.files.find((changed) => changed.fileId === fileId);
		if (file === undefined) {
			throw new Error(`The review changes no file ${fileId}.`);
		}
		const { ownerIds } = file;
		const seen = behaviorAround(on, { fileId, path: pathOf(file), ownerIds });
		return provider.work.mark(on, fileId, await behaviorDigest(seen));
	}
	/** Marks a file as reviewed, by hand, and says whether that was saved. */
	const mark = (fileId: string) =>
		isSaved(changeMarks(async (on) => ({ marks: await markOn(on, fileId) })));
	/** Marks a file, or takes its mark off, whoever or whatever made it. */
	const toggleMark = (fileId: string) =>
		isSaved(
			changeMarks(async (on) => ({
				marks: await (marked.value.has(fileId)
					? provider.work.unmark(on, fileId)
					: markOn(on, fileId)),
			})),
		);
	/** Marks the files of a group, if the group is still the one the reviewer was shown. */
	const markGroup = async ({ pattern }: GroupPreview): Promise<BatchResult> =>
		(await changeMarks((on) => provider.work.markGroup(on, pattern))).result;
	/** Takes off the marks one batch made, and gives how many. */
	const undoGroup = async (batchId: string): Promise<number> =>
		(await changeMarks((on) => provider.work.undoGroup(on, batchId))).removed;

	function changeNotes(change: (on: Review) => Promise<Notes>): Promise<boolean> {
		const on = opened();
		return isSaved(change(on).then((notes) => keep(on, { notes })));
	}
	/** Keeps an unsent comment of its place. An empty one is no draft. */
	const keepDraft = (anchor: Place, body: string) =>
		changeNotes((on) => provider.work.keepDraft(on, anchor, body));
	/** Adds a comment, which takes the place of its draft, and says whether that was saved. */
	const addComment = (anchor: Place, body: string) =>
		changeNotes((on) => provider.work.addComment(on, anchor, body));
	const removeComment = (id: string) => changeNotes((on) => provider.work.removeComment(on, id));
	/** Puts back a comment that was removed. */
	const restoreComment = (comment: Comment) =>
		changeNotes((on) => provider.work.restoreComment(on, comment));
	/** Saves the decision, with the revision it's made on, and says whether that worked. */
	const decide = (kind: Decision["kind"], body: string) =>
		changeNotes((on) => provider.work.decide(on, kind, body));

	return {
		isRead: computed(() => work.value !== undefined),
		saving: computed(() => provider.problem.value === undefined),
		savedWhere: provider.savedWhere,
		problem: provider.problem,
		notices: provider.notices,
		marks,
		marked,
		notes,
		mark,
		toggleMark,
		markGroup,
		undoGroup,
		keepDraft,
		addComment,
		removeComment,
		restoreComment,
		decide,
	};
});
