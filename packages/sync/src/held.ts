import type { Pattern, ReviewEvent } from "@mergemap/contracts";

/**
 * Which actions wait behind a group that the service doesn't have. Sent before it, an unmark would
 * find nothing there, and the group would then mark the file again.
 *
 * @param patterns The groups of the open review. One that it doesn't list can hold no file.
 * @template Why What an item says while it waits.
 */
export function heldGroups<Why>(patterns: Array<Pattern>) {
	/** Each held group by its batch, with the files it's about. */
	const groups = new Map<string, { why: Why; fileIds: ReadonlySet<string>; isUndone: boolean }>();
	/** Each file with an action that waits. */
	const files = new Map<string, Why>();

	return {
		/** Takes a mark that stays here. Only a group's holds others. */
		hold({ operationId, action }: ReviewEvent, why: Why): void {
			if (action.kind !== "mark-group") {
				return;
			}
			const { patternId, manifestDigest } = action;
			const group = patterns.find(
				(pattern) => pattern.id === patternId && pattern.manifestDigest === manifestDigest,
			);
			const fileIds = new Set(group?.matches.map(({ fileId }) => fileId));
			groups.set(operationId, { why, fileIds, isUndone: false });
		},
		/**
		 * Why an action waits behind a held group, or nothing when it can go. It's asked once for each
		 * action, in their order.
		 */
		waitOf({ action }: ReviewEvent): Why | undefined {
			if (action.kind === "undo-group") {
				const group = groups.get(action.batchId);
				if (group !== undefined) {
					group.isUndone = true;
				}
				return group?.why;
			}
			if (action.kind !== "mark-file" && action.kind !== "unmark-file") {
				return undefined;
			}
			const { fileId } = action;
			const holding = [...groups.values()].find((it) => !it.isUndone && it.fileIds.has(fileId));
			const why = files.get(fileId) ?? holding?.why;
			if (why !== undefined) {
				files.set(fileId, why);
			}
			return why;
		},
	};
}
