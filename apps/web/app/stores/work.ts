import type { ReviewMark } from "@mergemap/contracts";
import { behaviorDigest, isActive } from "@mergemap/review";
import { defineStore } from "pinia";
import { computed, shallowRef, watch } from "vue";

import { behaviorAround } from "../review/behavior";
import type { GroupPreview } from "../review/groups";
import { spotKey, spotOf } from "../review/notes";
import { NotSavedError } from "../review/provider";
import type { GroupMarked, GroupUndone, Notes, Place, Review, Spot } from "../review/provider";
import { useReviewProvider, useReviewStore } from "./review";

export { isSamePlace } from "../review/notes";

export type Comment = Notes["comments"][number];
export type Decision = NonNullable<Notes["decision"]>;

/** What an action gave, or nothing when it wasn't saved. The provider's `problem` then says why. */
async function savedResult<T>(action: Promise<T>): Promise<T | undefined> {
	try {
		return await action;
	} catch (error) {
		if (error instanceof NotSavedError) {
			return undefined;
		}
		throw error;
	}
}
/** Whether an action was saved. */
const isSaved = async (action: Promise<unknown>): Promise<boolean> =>
	(await savedResult(action.then(() => true))) ?? false;

/** What a draft goes by among those of every comparison of every review. */
const draftKey = ({ id, scope }: Review, place: Place): string =>
	JSON.stringify([id, scope.comparisonId, spotKey(spotOf(place))]);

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

	/** Why work isn't being saved. A read-only comparison says so only once something is tried on it. */
	const problem = computed(() => reviews.refusal ?? provider.problem.value);

	/** How many times the work here changed, which tells an older read from a newer one. */
	let changes = 0;
	/** Keeps a part of the work, unless another review has opened since. */
	function keep(on: Review, part: Partial<{ marks: Array<ReviewMark>; notes: Notes }>): void {
		if (read.value?.review === on) {
			changes += 1;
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
			} else {
				read.value = undefined;
			}
		},
		{ immediate: true },
	);

	// The service's answers change the work too, like one that refuses a mark.
	watch(
		() => provider.sync?.items.value,
		async () => {
			const on = read.value?.review;
			let before: number | undefined;
			while (on !== undefined && read.value?.review === on && before !== changes) {
				before = changes;
				const saved = await provider.work.read(on).catch(() => undefined);
				if (saved !== undefined && read.value?.review === on && before === changes) {
					read.value = { review: on, ...saved };
				}
			}
		},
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
			if (!reviews.mayWrite(on)) {
				throw new NotSavedError(reviews.refusal);
			}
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
		const seen = behaviorAround(on, file);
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
	/**
	 * Marks the files of a group, if the group is still the one the reviewer was shown. Gives nothing
	 * when it wasn't saved for another reason, which `problem` says.
	 */
	const markGroup = async ({ pattern }: GroupPreview): Promise<GroupMarked | undefined> =>
		(await savedResult(changeMarks((on) => provider.work.markGroup(on, pattern))))?.result;
	/** Takes off the marks one batch made. Gives nothing when it wasn't saved, like `markGroup`. */
	const undoGroup = async (batchId: string): Promise<GroupUndone | undefined> =>
		(await savedResult(changeMarks((on) => provider.work.undoGroup(on, batchId))))?.result;

	async function changeNotes(change: (on: Review) => Promise<Notes>): Promise<boolean> {
		const on = opened();
		if (!reviews.mayWrite(on)) {
			return false;
		}
		return isSaved(change(on).then((notes) => keep(on, { notes })));
	}
	/**
	 * The last text of each draft until it's saved, by its comparison and spot. The page holds the only
	 * copy, so it outlasts its editor and a visit to another review.
	 */
	const unsaved = shallowRef<
		ReadonlyMap<string, Spot & { reviewId: string; comparisonId: string; body: string }>
	>(new Map());
	watch(
		() => provider.lost?.value,
		(lost) => {
			unsaved.value = new Map(
				[...unsaved.value].filter(([, { reviewId }]) => reviewId !== lost?.reviewId),
			);
		},
	);
	/** Lets go of a draft that's saved, unless something else was typed since. */
	function letGo(key: string, body: string): void {
		if (unsaved.value.get(key)?.body === body) {
			unsaved.value = new Map([...unsaved.value].filter(([held]) => held !== key));
		}
	}
	/** Keeps an unsent comment of its place. An empty one is no draft. */
	async function keepDraft(place: Place, body: string): Promise<boolean> {
		const on = opened();
		const key = draftKey(on, place);
		const { comparisonId } = on.scope;
		const held = { ...spotOf(place), reviewId: on.id, comparisonId, body };
		unsaved.value = new Map([...unsaved.value, [key, held]]);
		const isKept = await changeNotes(() => provider.work.keepDraft(on, place, body));
		if (isKept) {
			letGo(key, body);
		}
		return isKept;
	}
	/** Adds a comment, which takes the place of its draft, and says whether that was saved. */
	async function addComment(place: Place, body: string): Promise<boolean> {
		const on = opened();
		const isAdded = await changeNotes(() => provider.work.addComment(on, place, body));
		if (isAdded) {
			letGo(draftKey(on, place), body);
		}
		return isAdded;
	}
	const removeComment = (id: string) => changeNotes((on) => provider.work.removeComment(on, id));
	/** Puts back a comment that was removed. */
	const restoreComment = (comment: Comment) =>
		changeNotes((on) => provider.work.restoreComment(on, comment));
	/** Saves the decision, with the revision it's made on, and says whether that worked. */
	const decide = (kind: Decision["kind"], body: string) =>
		changeNotes((on) => provider.work.decide(on, kind, body));

	return {
		isRead: computed(() => work.value !== undefined),
		saving: computed(() => problem.value === undefined),
		savedWhere: provider.savedWhere,
		marksGroups: computed(() => provider.marksGroups.value),
		problem,
		notices: provider.notices,
		citationProblems: computed(() => provider.citationProblems?.value ?? []),
		marks,
		marked,
		notes,
		unsaved: computed(() =>
			[...unsaved.value.values()].filter(
				({ reviewId, comparisonId }) =>
					reviewId === review.value?.id && comparisonId === review.value.scope.comparisonId,
			),
		),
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
