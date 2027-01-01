import type { Pattern, ReviewAction } from "@mergemap/contracts";
import { defineStore } from "pinia";
import { computed } from "vue";

import type { SyncItem, SyncState } from "../review/provider";
import { useReviewProvider } from "./review";
import { useWorkStore } from "./work";

/** Where one thing on the page stands, with the item to act on when it isn't synced. */
export interface Standing {
	state: SyncState;
	reason?: string;
	item?: SyncItem;
}

/** Which of the reviewer's work the service has. Nothing has a state where nothing is sent. */
export const useSyncStore = defineStore("sync", () => {
	const { sync, account } = useReviewProvider();
	const work = useWorkStore();
	const items = computed(() => sync?.items.value);
	const oldDrafts = computed(() => sync?.oldDrafts?.value ?? []);
	const failed = computed(
		() => items.value?.filter(({ state }) => state === "failed" || state === "restricted") ?? [],
	);

	/** Where the actions about one thing stand. One that failed says more than one that waits. */
	function standingOf(
		isDone: boolean,
		isAbout: (action: ReviewAction, id: string) => boolean,
	): Standing | undefined {
		if (items.value === undefined) {
			return undefined;
		}
		const own = items.value.filter(
			({ id, about, isElsewhere, isReplaced }) =>
				!isElsewhere && !isReplaced && about.kind === "action" && isAbout(about.action, id),
		);
		const item = own.find(({ state }) => state !== "pending") ?? own.at(-1);
		if (item !== undefined) {
			return { state: item.state, reason: item.reason, item };
		}
		return isDone ? { state: "synced" } : undefined;
	}

	/** What confirmed a group whose files aren't marked after all. It can be discarded, unlike marks. */
	const unmarkedGroups = computed(() =>
		failed.value.filter(
			({ about, canDiscard }) =>
				canDiscard && about.kind === "action" && about.action.kind === "mark-group",
		),
	);

	/** Whether an action made a batch of marks, or takes it off. */
	const isOfBatch = (batchId: string) => (action: ReviewAction, id: string) =>
		(action.kind === "mark-group" && id === batchId) ||
		(action.kind === "undo-group" && action.batchId === batchId);

	/** Where the mark of a file stands, which is where its group does when that made it or undid it. */
	function ofMark(fileId: string, isMarked: boolean): Standing | undefined {
		const last = work.marks.find((mark) => mark.fileId === fileId)?.history.at(-1);
		const isOfItsBatch = last?.batchId === undefined ? () => false : isOfBatch(last.batchId);
		const standing = standingOf(
			isMarked,
			(action, id) => ("fileId" in action && action.fileId === fileId) || isOfItsBatch(action, id),
		);
		const { about } = standing?.item ?? {};
		// What can be done about a group is at the group, and not at each of its files.
		return about?.kind === "action" && !("fileId" in about.action)
			? { state: standing?.state ?? "pending", reason: standing?.reason }
			: standing;
	}

	return {
		/** Whether the open review's work is sent to a service. */
		isTracked: computed(() => items.value !== undefined),
		items: computed(() => items.value ?? []),
		oldDrafts,
		failed,
		signInNeeded: computed(() => sync?.signInNeeded.value === true),
		/** Whether this page can start the sign-in. */
		signsIn: account !== undefined,
		isBehind: computed(() => sync?.isBehind?.value === true),
		opensNewest: computed(() => sync?.opensNewest?.value !== false),
		ofComment: (id: string) =>
			standingOf(true, (action) => "commentId" in action && action.commentId === id),
		ofMark,
		/** Where a batch of a group's marks stands. Nothing once it's undone and the service knows. */
		ofBatch: (batchId: string, hasMarks: boolean) => standingOf(hasMarks, isOfBatch(batchId)),
		unmarkedGroups,
		/** Why a group that was confirmed isn't marked, while it's still as it was then. */
		failuresOf: ({ id, manifestDigest }: Pattern) =>
			unmarkedGroups.value.filter(
				({ about }) =>
					about.kind === "action" &&
					about.action.kind === "mark-group" &&
					about.action.patternId === id &&
					about.action.manifestDigest === manifestDigest,
			),
		ofFinding: (id: string, isResolved: boolean) =>
			standingOf(isResolved, (action) => "evidenceId" in action && action.evidenceId === id),
		ofDecision: (isDecided: boolean) => standingOf(isDecided, ({ kind }) => kind === "decide"),
		retry: async (id: string) => sync?.retry?.(id),
		discard: async (id: string) => sync?.discard?.(id),
	};
});
