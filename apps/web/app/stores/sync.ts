import type { ReviewAction } from "@mergemap/contracts";
import { defineStore } from "pinia";
import { computed } from "vue";

import type { SyncItem, SyncState } from "../review/provider";
import { useReviewProvider } from "./review";

/** Where one thing on the page stands, with the item to act on when it isn't synced. */
export interface Standing {
	state: SyncState;
	reason?: string;
	item?: SyncItem;
}

/** Which of the reviewer's work the service has. Nothing has a state where nothing is sent. */
export const useSyncStore = defineStore("sync", () => {
	const { sync, account } = useReviewProvider();
	const items = computed(() => sync?.items.value);
	const oldDrafts = computed(() => sync?.oldDrafts?.value ?? []);
	const failed = computed(
		() => items.value?.filter(({ state }) => state === "failed" || state === "restricted") ?? [],
	);

	/** Where the actions about one thing stand. One that failed says more than one that waits. */
	function standingOf(
		isDone: boolean,
		isAbout: (action: ReviewAction) => boolean,
	): Standing | undefined {
		if (items.value === undefined) {
			return undefined;
		}
		const own = items.value.filter(
			({ about, isElsewhere, isReplaced }) =>
				!isElsewhere && !isReplaced && about.kind === "action" && isAbout(about.action),
		);
		const item = own.find(({ state }) => state !== "pending") ?? own.at(-1);
		if (item !== undefined) {
			return { state: item.state, reason: item.reason, item };
		}
		return isDone ? { state: "synced" } : undefined;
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
		ofMark: (fileId: string, isMarked: boolean) =>
			standingOf(isMarked, (action) => "fileId" in action && action.fileId === fileId),
		ofFinding: (id: string, isResolved: boolean) =>
			standingOf(isResolved, (action) => "evidenceId" in action && action.evidenceId === id),
		ofDecision: (isDecided: boolean) => standingOf(isDecided, ({ kind }) => kind === "decide"),
		retry: async (id: string) => sync?.retry?.(id),
		discard: async (id: string) => sync?.discard?.(id),
	};
});
