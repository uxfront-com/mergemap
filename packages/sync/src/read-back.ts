import type { EventsAnswer } from "@mergemap/api";
import type { ReviewAction, SnapshotManifest } from "@mergemap/contracts";

import { fileIdsOf, sentSnapshotIdOf } from "./project";
import { readEvents } from "./service";
import type { Pinned, SyncService } from "./service";

/** The reviewer's own ID in every store on this machine. */
const LOCAL_ACTOR = "local";

/** A review as this machine holds it. */
export interface LocalReview {
	reviewId: string;
	/** Its current snapshot. */
	manifest: SnapshotManifest;
}

/** An action with the local ID of its file, where this machine knows the file. */
function withLocalFile(action: ReviewAction, localIds: Map<string, string>): ReviewAction {
	const idOf = (fileId: string) => localIds.get(fileId) ?? fileId;
	switch (action.kind) {
		case "mark-file":
		case "unmark-file":
			return { ...action, fileId: idOf(action.fileId) };
		case "add-comment":
			return {
				...action,
				anchor: { ...action.anchor, fileId: idOf(action.anchor.fileId) },
			};
		default:
			return action;
	}
}

/**
 * Reads the review's events from the service, with the IDs this machine knows them by: the
 * account's own events are `local`, and everybody else's keep their ID. An event on another
 * comparison keeps its snapshot and file IDs.
 *
 * @param after The cursor to read on from, which starts at 0.
 * @throws SyncServiceError when the service can't be reached or refuses.
 */
export async function readBack({
	service,
	pinned,
	accountId,
	review: { reviewId, manifest },
	after,
}: {
	service: SyncService;
	pinned: Pinned;
	accountId: string;
	review: LocalReview;
	after: number;
}): Promise<EventsAnswer> {
	const { events, cursor } = await readEvents(service, pinned.reviewId, after);
	const { local } = fileIdsOf(manifest);
	const sentSnapshotId = sentSnapshotIdOf(manifest, pinned.comparison);
	return {
		events: events.map((event) => {
			const known = {
				...event,
				reviewId,
				actorId: event.actorId === accountId ? LOCAL_ACTOR : event.actorId,
			};
			if (event.comparisonId !== manifest.comparison.id) {
				return known;
			}
			return {
				...known,
				snapshotId: event.snapshotId === sentSnapshotId ? manifest.snapshotId : event.snapshotId,
				action: withLocalFile(event.action, local),
			};
		}),
		cursor,
	};
}
