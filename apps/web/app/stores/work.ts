import type { Anchor, ReviewMark } from "@mergemap/contracts";
import {
	applyBatch,
	behaviorDigest,
	isActive,
	markFile,
	undoBatch,
	unmarkFile,
} from "@mergemap/review";
import type { BatchResult, MarkRequest } from "@mergemap/review";
import { defineStore } from "pinia";
import { computed, shallowRef, watch } from "vue";

import { behaviorAround } from "../review/behavior";
import type { GroupPreview } from "../review/groups";
import type { Notes, Review } from "../review/provider";
import { pathOf } from "../review/selection";
import { useReviewProvider, useReviewStore } from "./review";

export type Comment = Notes["comments"][number];
export type Decision = NonNullable<Notes["decision"]>;

/** Whether two anchors are the same place to write at: one side's line, or the whole file. */
export function isSamePlace(a: Anchor, b: Anchor): boolean {
	if (a.fileId !== b.fileId || a.target.kind === "file" || b.target.kind === "file") {
		return a.fileId === b.fileId && a.target.kind === b.target.kind;
	}
	return a.target.side === b.target.side && a.target.startLine === b.target.startLine;
}

const withoutDraft = ({ drafts }: Notes, anchor: Anchor) =>
	drafts.filter((draft) => !isSamePlace(draft.anchor, anchor));

/** What one click asks for. Each has an operation of its own, so repeating a click counts. */
const requestOn = ({ scope: { reviewId, reviewerId } }: Review): MarkRequest => ({
	reviewId,
	reviewerId,
	actorId: reviewerId,
	operationId: crypto.randomUUID(),
	at: new Date().toISOString(),
});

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

	const listMarks = ({ scope }: Review) =>
		provider.marks.transaction(scope, (saved) => saved.list());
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
				const [savedMarks, savedNotes] = await Promise.all([
					listMarks(opened),
					provider.notes.read(opened.scope),
				]);
				if (review.value === opened) {
					read.value = { review: opened, marks: savedMarks, notes: savedNotes };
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
	function changeMarks<T>(change: (on: Review) => Promise<T>): Promise<T> {
		const on = opened();
		const next = last.then(async () => {
			const result = await change(on);
			keep(on, { marks: await listMarks(on) });
			return result;
		});
		last = next.catch(() => undefined);
		return next;
	}

	async function markOn(on: Review, fileId: string): Promise<void> {
		const file = on.manifest.files.find((changed) => changed.fileId === fileId);
		if (file === undefined) {
			throw new Error(`The review changes no file ${fileId}.`);
		}
		const { ownerIds } = file;
		const seen = behaviorAround(on, { fileId, path: pathOf(file), ownerIds });
		const contextDigest = await behaviorDigest(seen);
		const request = { ...requestOn(on), contextDigest };
		await markFile(request, file, on.scope.comparisonId, provider.marks);
	}
	/** Marks a file as reviewed, by hand. */
	const mark = (fileId: string) => changeMarks((on) => markOn(on, fileId));
	/** Marks a file, or takes its mark off, whoever or whatever made it. */
	const toggleMark = (fileId: string) =>
		changeMarks(async (on) => {
			if (marked.value.has(fileId)) {
				const { comparisonId } = on.scope;
				await unmarkFile({ ...requestOn(on), comparisonId, fileId }, provider.marks);
			} else {
				await markOn(on, fileId);
			}
		});
	/** Marks the files of a group, if the group is still the one the reviewer was shown. */
	const markGroup = ({ pattern: shown }: GroupPreview): Promise<BatchResult> =>
		changeMarks(async (on) => {
			const pattern = on.patterns.find(({ id }) => id === shown.id);
			if (pattern === undefined) {
				return { ok: false, reason: "stale-preview", fileIds: [] };
			}
			const { manifestDigest } = shown;
			const request = { ...requestOn(on), batchId: crypto.randomUUID(), manifestDigest };
			return applyBatch(request, { pattern, files: on.manifest.files }, provider.marks);
		});
	/** Takes off the marks one batch made, and gives how many. */
	const undoGroup = (batchId: string): Promise<number> =>
		changeMarks(async (on) => {
			const { comparisonId } = on.scope;
			const request = { ...requestOn(on), comparisonId, batchId };
			return (await undoBatch(request, provider.marks)).removed.length;
		});

	async function changeNotes(change: (saved: Notes) => Notes): Promise<void> {
		const on = opened();
		keep(on, { notes: await provider.notes.update(on.scope, change) });
	}
	/** Keeps an unsent comment of its place. An empty one is no draft. */
	const keepDraft = (anchor: Anchor, body: string) =>
		changeNotes((saved) => ({
			...saved,
			drafts: [...withoutDraft(saved, anchor), ...(body.trim() === "" ? [] : [{ anchor, body }])],
		}));
	/** Adds a comment, which takes the place of its draft. */
	const addComment = (anchor: Anchor, body: string) =>
		changeNotes((saved) => ({
			...saved,
			drafts: withoutDraft(saved, anchor),
			comments: [
				...saved.comments,
				{ id: crypto.randomUUID(), anchor, body, at: new Date().toISOString() },
			],
		}));
	const removeComment = (id: string) =>
		changeNotes((saved) => ({
			...saved,
			comments: saved.comments.filter((comment) => comment.id !== id),
		}));
	/** Puts back a comment that was removed. */
	const restoreComment = (comment: Comment) =>
		changeNotes((saved) => ({ ...saved, comments: [...saved.comments, comment] }));
	/** Saves the decision, with the revision it's made on. */
	const decide = (kind: Decision["kind"], body: string) => {
		const { id, head } = opened().manifest.comparison;
		const at = new Date().toISOString();
		return changeNotes((saved) => ({
			...saved,
			decision: { kind, body, comparisonId: id, head, at },
		}));
	};

	return {
		isRead: computed(() => work.value !== undefined),
		saving: provider.saving,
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
