import type { EventsAnswer } from "@mergemap/api";
import type { ReviewAction } from "@mergemap/contracts";

import { evidenceIdsOf, fileIdsOf, isPinned, sentSnapshotIdOf } from "./project";
import type { SentIds, SnapshotContent } from "./project";
import { readEvents } from "./service";
import type { Pinned, SyncService } from "./service";

/** The reviewer's own ID in every store on this machine. */
const LOCAL_ACTOR = "local";

/** A review as this machine holds it. */
export interface LocalReview extends SnapshotContent {
	reviewId: string;
}

/** An action with the local IDs of its comparison, its file and its finding, where they're known. */
function withLocalIds(
	action: ReviewAction,
	comparisonId: string,
	{ files, evidence }: Record<"files" | "evidence", SentIds>,
): ReviewAction {
	const idOf = (fileId: string) => files.local.get(fileId) ?? fileId;
	switch (action.kind) {
		case "mark-file":
		case "unmark-file":
			return { ...action, fileId: idOf(action.fileId) };
		case "add-comment":
			return {
				...action,
				anchor: { ...action.anchor, comparisonId, fileId: idOf(action.anchor.fileId) },
			};
		case "resolve-finding":
		case "reopen-finding":
			return { ...action, evidenceId: evidence.local.get(action.evidenceId) ?? action.evidenceId };
		default:
			return action;
	}
}

/**
 * Reads the review's events from the service, with the IDs this machine knows them by: the
 * account's own events are `local`, and everybody else's keep their ID. An event on another
 * comparison keeps its snapshot, file and finding IDs.
 *
 * @param after The cursor to read on from, which starts at 0.
 * @throws SyncServiceError when the service can't be reached or refuses.
 */
export async function readBack({
	service,
	pinned,
	accountId,
	review: { reviewId, manifest, evidence },
	after,
}: {
	service: SyncService;
	pinned: Pinned;
	accountId: string;
	review: Pick<LocalReview, "reviewId" | "manifest" | "evidence">;
	after: number;
}): Promise<EventsAnswer> {
	const { events, cursor } = await readEvents(service, pinned.reviewId, after);
	const { comparison } = manifest;
	const files = fileIdsOf(manifest, pinned.comparison);
	const ids = { files, evidence: evidenceIdsOf(evidence, pinned.comparison, files) };
	const sentSnapshotId = sentSnapshotIdOf(manifest, pinned.comparison);
	return {
		events: events.map((event) => {
			const known = {
				...event,
				reviewId,
				actorId: event.actorId === accountId ? LOCAL_ACTOR : event.actorId,
			};
			if (event.comparisonId !== pinned.comparison.id || !isPinned(comparison, pinned.comparison)) {
				return known;
			}
			return {
				...known,
				comparisonId: comparison.id,
				snapshotId: event.snapshotId === sentSnapshotId ? manifest.snapshotId : event.snapshotId,
				action: withLocalIds(event.action, comparison.id, ids),
			};
		}),
		cursor,
	};
}
