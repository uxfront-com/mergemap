import type { EventsAnswer } from "@mergemap/api";
import type { ReviewAction, ReviewEvent } from "@mergemap/contracts";

import { localGroupOf } from "./groups";
import {
	evidenceIdsOf,
	fileIdsOf,
	isPinned,
	localContextDigest,
	sentSnapshotIdOf,
} from "./project";
import type { EventScope, SentIds, SnapshotContent } from "./project";
import { readEvents } from "./service";
import type { Pinned, SyncService } from "./service";
import { projectReview } from "./sync";

/** The reviewer's own ID in every store on this machine. */
const LOCAL_ACTOR = "local";

/** A review as this machine holds it. */
export interface LocalReview extends SnapshotContent {
	reviewId: string;
}

/**
 * An action with the local IDs of its comparison, its file and its finding, where they're known. A
 * group's takes what is sent now, and an undo has one ID on both sides.
 */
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
 * comparison keeps its snapshot, file and finding IDs, and one on a group that isn't sent now keeps
 * the group's. A mark gets the digest it would have here, or reads as outdated when it isn't on
 * what is sent now.
 *
 * @param after The cursor to read on from, which starts at 0.
 * @throws SyncServiceError when the service can't be reached or refuses.
 */
export async function readBack({
	service,
	pinned,
	localPolicy,
	accountId,
	review,
	after,
}: {
	service: SyncService;
	pinned: Pinned;
	localPolicy: unknown;
	accountId: string;
	review: LocalReview;
	after: number;
}): Promise<EventsAnswer> {
	const { reviewId, manifest, evidence } = review;
	const { events, cursor } = await readEvents(service, pinned.reviewId, after);
	const { comparison } = manifest;
	const files = fileIdsOf(manifest, pinned.comparison);
	const ids = { files, evidence: evidenceIdsOf(evidence, pinned.comparison, files) };
	const sentSnapshotId = sentSnapshotIdOf(manifest, pinned.comparison);
	let scope: Promise<EventScope | undefined> | undefined;
	/** What a sync sends now, which only the marks of a file and of a group need. */
	const sentNow = () =>
		(scope ??= projectReview(review, pinned, localPolicy).then((projection) =>
			"failed" in projection ? undefined : projection.scope,
		));
	const actionHere = async (given: ReviewAction): Promise<ReviewAction> => {
		const action = withLocalIds(given, comparison.id, ids);
		if (action.kind === "mark-file") {
			return { ...action, contextDigest: await localContextDigest(action, await sentNow()) };
		}
		if (action.kind === "mark-group") {
			const now = await sentNow();
			return {
				...action,
				...(now && localGroupOf(action, now.local.patterns, now.sent.patterns)),
			};
		}
		return action;
	};
	const known = events.map(async (event): Promise<ReviewEvent> => {
		const own = {
			...event,
			reviewId,
			actorId: event.actorId === accountId ? LOCAL_ACTOR : event.actorId,
		};
		if (event.comparisonId !== pinned.comparison.id || !isPinned(comparison, pinned.comparison)) {
			return own;
		}
		return {
			...own,
			comparisonId: comparison.id,
			snapshotId: event.snapshotId === sentSnapshotId ? manifest.snapshotId : event.snapshotId,
			action: await actionHere(event.action),
		};
	});
	return { events: await Promise.all(known), cursor };
}
