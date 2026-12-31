import { createHash } from "node:crypto";

import type { ReviewEvent, SnapshotManifest } from "@mergemap/contracts";
import { notesOf } from "@mergemap/review";
import type { PendingAction, PendingLog } from "@mergemap/sqlite";

import { stricterPolicy } from "./policy";
import { fileIdsOf, isPinned, projectEvent, projectSnapshot, PROJECTION_VERSION } from "./project";
import type { FileIds, Unsendable, Withheld } from "./project";
import type { LocalReview } from "./read-back";
import { completeRun, readEvents, sendEvent, startRun, SyncServiceError } from "./service";
import type { Pinned, SyncService } from "./service";
import type { TextProblem } from "./text";

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;

/**
 * Where an item stands. `pending` waits for a later sync, `synced` is on the service, `restricted`
 * stays on this machine by a rule, and `failed` can't be sent as it is.
 */
export type State = "pending" | "synced" | "restricted" | "failed";

/** Why an item is restricted or failed. */
export type Reason =
	/** Its base and head aren't the ones that the provider has for the pull request. */
	| "not-on-pull-request"
	/** The comment was removed before any of it was sent, so neither is. */
	| "removed-before-sync"
	/** It removes or restores a comment that the service doesn't have. */
	| "comment-not-synced"
	| TextProblem
	| Unsendable
	/** The service has a later snapshot of the pull request, perhaps by a newer Mergemap. */
	| "newer-snapshot"
	/** The service refused the run twice as in conflict with another one. */
	| "conflict"
	/** The account can't reach the review on the service. */
	| "no-access"
	| "refused"
	/** Marks with no event to send. */
	| "marks-only"
	/** An entry of the log that can't be read, so nothing says which review it's on. */
	| "unreadable";

/** One thing to sync, and where it stands. */
export interface Item {
	kind: "snapshot" | "event";
	/** The local snapshot's ID, or the operation's. An unreadable entry has `unreadable-1`. */
	id: string;
	state: State;
	reason?: Reason;
	/** What the snapshot is sent without. */
	withheld?: Array<Withheld>;
}

export interface SyncResult {
	/** The snapshot, then every unsent action of the review, oldest first. */
	items: Array<Item>;
	/** The credential has ended. Everything not sent yet waits for a new one. */
	signInNeeded: boolean;
	/** The seconds the service asked to wait. */
	retryAfter?: number;
}

/** Why an answer is the end of one item, or nothing when it's the end of the whole sync for now. */
function refusalOf(error: SyncServiceError): "conflict" | "no-access" | "refused" | undefined {
	if (error.signInNeeded || error.isPassing) {
		return undefined;
	}
	if (error.isConflict) {
		return "conflict";
	}
	return error.status === HTTP_FORBIDDEN || error.status === HTTP_NOT_FOUND
		? "no-access"
		: "refused";
}

/** What a call was refused for, or nothing when it worked. An error that ends the sync goes on. */
async function refusalIn(call: Promise<void>): Promise<ReturnType<typeof refusalOf>> {
	try {
		await call;
		return undefined;
	} catch (error) {
		const refusal = error instanceof SyncServiceError ? refusalOf(error) : undefined;
		if (refusal === undefined) {
			throw error;
		}
		return refusal;
	}
}

/** Sends a snapshot as one run, however often it's called. */
async function sendSnapshot(
	service: SyncService,
	comparisonId: string,
	operationId: string,
	manifest: SnapshotManifest,
): Promise<void> {
	const run = await startRun(service, comparisonId, operationId);
	if (run === "completed") {
		return;
	}
	try {
		await completeRun(service, run, manifest);
	} catch (error) {
		if (!(error instanceof SyncServiceError && error.isConflict)) {
			throw error;
		}
		// The lease has expired, or another process holds the run's current one.
		const next = await startRun(service, comparisonId, operationId);
		if (next !== "completed") {
			await completeRun(service, next, manifest);
		}
	}
}

/** The same for the same content under the same rules, so a repeat after a crash is one run. */
const runOperationOf = (...facts: Array<string | number>): string =>
	`run_${createHash("sha256").update(JSON.stringify(facts)).digest("hex")}`;

/** Whether an unsent action is on a review. Marks that name none can be on any. */
const isOn = (reviewId: string, action: PendingAction): boolean =>
	action.kind === "event"
		? action.event.reviewId === reviewId
		: action.marks.length === 0 || action.marks.some((mark) => mark.reviewId === reviewId);

/** An unsent event and the item that says where it stands. */
interface Unsent {
	event: ReviewEvent;
	item: Item;
}

/**
 * Sends a review to the service: its snapshot, then what the reviewer did on it, oldest first. Only
 * what the stricter of both policies lets through leaves the machine, and only for the comparison
 * that the service pinned. An action leaves the pending log once the service has it, so a sync that
 * stops at any moment can run again.
 *
 * It never throws for an answer of the service. An error of the pending log goes on to the caller.
 *
 * @param pinned Nothing when the pull request couldn't be pinned. Then nothing is sent, and all of
 * it waits.
 * @param onChange Called with each item at first, and again whenever it changes.
 */
export async function syncReview({
	service,
	pinned,
	localPolicy,
	accountId,
	review: { reviewId, manifest },
	pending,
	onChange,
}: {
	service: SyncService;
	pinned: Pinned | undefined;
	localPolicy: unknown;
	/** The signed-in account, as the service names it. */
	accountId: string;
	review: LocalReview;
	pending: PendingLog;
	onChange?: (item: Item) => void;
}): Promise<SyncResult> {
	const items: Array<Item> = [];
	const change = (item: Item, fields: Partial<Item>) => {
		Object.assign(item, fields);
		onChange?.({ ...item });
	};
	const track = (kind: Item["kind"], id: string): Item => {
		const item: Item = { kind, id, state: "pending" };
		items.push(item);
		change(item, {});
		return item;
	};

	const { actions, unreadable } = await pending.list();
	const snapshot = track("snapshot", manifest.snapshotId);
	const unsent: Array<Unsent> = [];
	for (const action of actions.filter((it) => isOn(reviewId, it))) {
		const item = track("event", action.operationId);
		if (action.kind === "marks") {
			change(item, { state: "failed", reason: "marks-only" });
		} else {
			unsent.push({ event: action.event, item });
		}
	}
	for (const index of unreadable.keys()) {
		change(track("event", `unreadable-${index + 1}`), { state: "failed", reason: "unreadable" });
	}
	if (pinned === undefined) {
		return { items, signInNeeded: false };
	}

	const onPullRequest = unsent.filter(({ event, item }) => {
		if (event.comparisonId === pinned.comparison.id) {
			return true;
		}
		change(item, { state: "restricted", reason: "not-on-pull-request" });
		return false;
	});
	if (!isPinned(manifest.comparison, pinned.comparison)) {
		change(snapshot, { state: "restricted", reason: "not-on-pull-request" });
		return { items, signInNeeded: false };
	}

	const policy = stricterPolicy(pinned.policy, localPolicy);
	const fileIds = fileIdsOf(manifest);
	const projected = await projectSnapshot(manifest, pinned.comparison, policy, fileIds);
	if ("failed" in projected) {
		change(snapshot, { state: "failed", reason: projected.failed });
		return { items, signInNeeded: false };
	}
	if (projected.withheld.length > 0) {
		change(snapshot, { withheld: projected.withheld });
	}

	const { snapshotId } = projected.manifest;
	const operationId = runOperationOf(pinned.id, snapshotId, policy, PROJECTION_VERSION);
	try {
		const refusal = await refusalIn(
			sendSnapshot(service, pinned.id, operationId, projected.manifest),
		);
		if (refusal !== undefined) {
			change(snapshot, { state: "failed", reason: refusal });
			return { items, signInNeeded: false };
		}
		change(snapshot, { state: "synced" });
		await sendEvents(onPullRequest, {
			service,
			reviewId: pinned.reviewId,
			snapshotId,
			accountId,
			fileIds,
			pending,
			change,
		});
	} catch (error) {
		if (!(error instanceof SyncServiceError)) {
			throw error;
		}
		const { signInNeeded, retryAfter } = error;
		return { items, signInNeeded, ...(retryAfter !== undefined && { retryAfter }) };
	}
	return { items, signInNeeded: false };
}

/** Sends events until one can't be sent now, which the error it throws says. */
async function sendEvents(
	unsent: Array<Unsent>,
	{
		service,
		reviewId,
		snapshotId,
		accountId,
		fileIds,
		pending,
		change,
	}: {
		service: SyncService;
		/** The review's ID on the service. */
		reviewId: string;
		/** The sent snapshot's. */
		snapshotId: string;
		accountId: string;
		fileIds: FileIds;
		pending: PendingLog;
		change: (item: Item, fields: Partial<Item>) => void;
	},
): Promise<void> {
	let received: Promise<Set<string>> | undefined;
	/** Whether an earlier sync got this event through and never heard so. */
	const wasReceived = async ({ operationId }: ReviewEvent): Promise<boolean> => {
		received ??= readEvents(service, reviewId, 0).then(
			({ events }) =>
				new Set(events.filter((it) => it.actorId === accountId).map((it) => it.operationId)),
		);
		return (await received).has(operationId);
	};
	const settle = async ({ event: { actorId, operationId }, item }: Unsent) => {
		await pending.acknowledge({ actorId, operationId });
		change(item, { state: "synced" });
	};

	const standing = new Set(
		notesOf(unsent.map(({ event }) => event)).comments.map((comment) => comment.id),
	);
	/** The comments the service doesn't have, and what that makes of an action on one. */
	const missing = new Map<string, Pick<Item, "state" | "reason">>();

	for (const entry of unsent) {
		const { event, item } = entry;
		const { action } = event;
		const outcome = "commentId" in action ? missing.get(action.commentId) : undefined;
		if (outcome !== undefined) {
			change(item, outcome);
			continue;
		}
		if (action.kind === "add-comment" && !standing.has(action.commentId)) {
			// The reviewer may have removed it for a secret that no pattern knows.
			if (await wasReceived(event)) {
				await settle(entry);
				continue;
			}
			const removed = { state: "restricted", reason: "removed-before-sync" } as const;
			missing.set(action.commentId, removed);
			change(item, removed);
			continue;
		}
		const keep = (state: "restricted" | "failed", reason: Reason) => {
			if (action.kind === "add-comment") {
				missing.set(action.commentId, { state, reason: "comment-not-synced" });
			}
			change(item, { state, reason });
		};

		const projected = await projectEvent(event, snapshotId, fileIds);
		if ("restricted" in projected) {
			keep("restricted", projected.restricted);
			continue;
		}
		if ("failed" in projected) {
			keep("failed", projected.failed);
			continue;
		}
		const refusal = await refusalIn(sendEvent(service, reviewId, projected.request));
		if (refusal === undefined || (refusal === "conflict" && (await wasReceived(event)))) {
			await settle(entry);
			continue;
		}
		keep("failed", refusal === "conflict" ? "newer-snapshot" : refusal);
		if (refusal === "no-access") {
			return;
		}
	}
}
