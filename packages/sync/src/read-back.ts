import type { EventsAnswer } from "@mergemap/api";
import type { Comparison, ReviewAction, ReviewEvent, SnapshotManifest } from "@mergemap/contracts";
import { knownPathOf } from "@mergemap/review";
import { comparisonIdOf, fileIdOf } from "@mergemap/snapshot";

import { localGroupOf } from "./groups";
import {
	evidenceIdsOf,
	fileIdsOf,
	isPinned,
	localContextDigest,
	sentSnapshotIdOf,
} from "./project";
import type { EventScope, SentIds, SnapshotContent } from "./project";
import { readEarlier, readEvents } from "./service";
import type { Pinned, SyncService } from "./service";
import { projectReview } from "./sync";

/** The reviewer's own ID in every store on this machine. */
export const LOCAL_ACTOR = "local";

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

/** A comparison that the review had on this machine. */
export interface EarlierComparison extends Pick<Comparison, "base" | "head"> {
	/** Its saved manifest, or nothing once that's gone. */
	manifest(): Promise<SnapshotManifest | undefined>;
}

/**
 * The reviewer's events that took a mark off on another comparison than the pinned one, with the IDs
 * this machine knows that comparison and its file by. Its saved manifest says which file it was, and
 * without that the service is asked, where a path says it. An event that neither can name is left
 * out, and so is every other kind.
 *
 * @param events Some of those that `readBack` gave.
 * @param knownIds The operations that are in the log here. Their events are given as they are, since
 * the log has them with its own IDs.
 * @throws SyncServiceError when the service can't be reached, or can't answer right now.
 */
export async function unmarksElsewhere({
	service,
	pinned,
	review,
	earlier,
	events,
	knownIds,
}: {
	service: SyncService;
	pinned: Pinned;
	review: LocalReview;
	earlier: Array<EarlierComparison>;
	events: Array<ReviewEvent>;
	knownIds: ReadonlySet<string>;
}): Promise<Array<ReviewEvent>> {
	const { repositoryId } = review.manifest.comparison;
	const namesOn = (comparisonId: string) => {
		// Both sides make the ID alike, each with its own ID of the repository.
		const here = earlier.find(
			(had) => comparisonIdOf(pinned.comparison.repositoryId, had) === comparisonId,
		);
		let saved: Promise<Map<string, string> | undefined> | undefined;
		const savedFiles = () =>
			(saved ??= (async () => {
				const manifest = await here?.manifest();
				return manifest && fileIdsOf(manifest, { id: comparisonId }).local;
			})());
		let asked: ReturnType<typeof readEarlier> | undefined;
		const there = () => (asked ??= readEarlier(service, pinned.reviewId, comparisonId));
		return {
			async comparisonId(): Promise<string | undefined> {
				const revisions = here ?? (await there())?.comparison;
				return revisions && comparisonIdOf(repositoryId, revisions);
			},
			async fileId(sentId: string): Promise<string | undefined> {
				const known = (await savedFiles())?.get(sentId);
				if (known !== undefined) {
					return known;
				}
				const file = (await there())?.files.find(({ fileId }) => fileId === sentId);
				const path = file && knownPathOf(file);
				return path === undefined ? undefined : fileIdOf(path);
			},
		};
	};
	const names = new Map<string, ReturnType<typeof namesOn>>();
	const unmarks: Array<ReviewEvent> = [];
	for (const event of events) {
		const { action, operationId } = event;
		if (action.kind !== "unmark-file" && action.kind !== "undo-group") {
			continue;
		}
		if (knownIds.has(operationId)) {
			unmarks.push(event);
			continue;
		}
		const on = names.get(event.comparisonId) ?? namesOn(event.comparisonId);
		names.set(event.comparisonId, on);
		const comparisonId = await on.comparisonId();
		const fileId = action.kind === "unmark-file" ? await on.fileId(action.fileId) : undefined;
		if (comparisonId === undefined) {
			continue;
		}
		if (action.kind === "undo-group") {
			// A batch goes by its operation, which is the same on both sides.
			unmarks.push({ ...event, comparisonId });
		} else if (fileId !== undefined) {
			unmarks.push({ ...event, comparisonId, action: { kind: action.kind, fileId } });
		}
	}
	return unmarks;
}
