import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { ReviewEvent } from "@mergemap/contracts";
import { notesOf } from "@mergemap/review";
import type { PendingAction, PendingLog } from "@mergemap/sqlite";

import { heldGroups } from "./held";
import { stricterPolicy } from "./policy";
import type { DataPolicy } from "./policy";
import {
	evidenceIdsOf,
	fileIdsOf,
	isPinned,
	projectEvent,
	projectSnapshot,
	PROJECTION_VERSION,
} from "./project";
import type { EventScope, SnapshotContent, Unsendable, Withheld } from "./project";
import type { LocalReview } from "./read-back";
import {
	artifactOf,
	completeRun,
	readEvents,
	readShown,
	sendEvent,
	startRun,
	SyncServiceError,
	takesGroupMarks,
	uploadArtifact,
} from "./service";
import type { ArtifactFile, Pinned, SyncService } from "./service";
import type { TextProblem } from "./text";

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

/** How often a refused upload is tried in another run. */
const MAX_REFUSED_UPLOADS = 3;
/** More runs of one content than this mean that something else is wrong. */
const MAX_RUNS = 100;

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
	/** It resolves or reopens a finding that the service doesn't have. */
	| "finding-not-synced"
	/** The service can't take the marks of a group yet. What is done on its files waits too. */
	| "groups-not-taken"
	/** The group isn't one of the open review's, or it has changed since. */
	| "group-not-in-snapshot"
	| TextProblem
	| Unsendable
	/** The service has a later snapshot of the pull request, perhaps by a newer Mergemap. */
	| "newer-snapshot"
	/** The service refused the run twice, or every run of the content, as in conflict. */
	| "conflict"
	/** The service reads another major version of the contract. */
	| "incompatible-version"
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
	/** What the service has of the snapshot, for the next call to take. */
	sent?: SentSnapshot;
}

/** A snapshot that the service has. Only `syncReview` makes one, and only it reads one. */
export interface SentSnapshot {
	/** The run's first operation, which only the same content under the same rules has. */
	readonly operationId: string;
}

/** Why an answer is the end of one item, or nothing when it's the end of the whole sync for now. */
function refusalOf(
	error: SyncServiceError,
): "incompatible-version" | "conflict" | "no-access" | "refused" | undefined {
	if (error.isIncompatible) {
		return "incompatible-version";
	}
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

const digestOf = (facts: Array<string | number>): string =>
	createHash("sha256").update(JSON.stringify(facts)).digest("hex");

/** The same for the same content under the same rules, so a repeat after a crash is one run. */
const runOperationOf = (...facts: Array<string | number>): string => `run_${digestOf(facts)}`;

/** Whether the service shows this content, or a comparison that was pinned after this one. */
async function isShown(
	service: SyncService,
	reviewId: string,
	{ manifest, behaviorChanges, evidence, patterns }: SnapshotContent,
): Promise<boolean> {
	let shown: Awaited<ReturnType<typeof readShown>>;
	try {
		shown = await readShown(service, reviewId);
	} catch (error) {
		if (error instanceof SyncServiceError && error.isIncompatible) {
			// What it shows is of another version, so it isn't this.
			return false;
		}
		throw error;
	}
	const { comparison } = (shown.manifest ?? {}) as { comparison?: { id?: unknown } };
	if (typeof comparison?.id !== "string") {
		throw new SyncServiceError();
	}
	return (
		comparison.id !== manifest.comparison.id ||
		isDeepStrictEqual(shown, { manifest, behaviorChanges, evidence, patterns })
	);
}

/**
 * Uploads and completes a run, and starts it again once when its lease has ended.
 *
 * @returns Whether it's completed. It isn't when the service refused the upload.
 */
async function finishRun(
	service: SyncService,
	first: { runId: string; lease: string },
	startAgain: () => ReturnType<typeof startRun>,
	{ manifest, files }: { manifest: SnapshotContent["manifest"]; files: Array<ArtifactFile> },
): Promise<boolean> {
	const finish = async (run: typeof first): Promise<boolean> => {
		for (const file of files) {
			try {
				await uploadArtifact(service, run, file);
			} catch (error) {
				if (error instanceof SyncServiceError && error.isInvalid) {
					return false;
				}
				throw error;
			}
		}
		await completeRun(service, run, manifest, files);
		return true;
	};
	try {
		return await finish(first);
	} catch (error) {
		if (!(error instanceof SyncServiceError && error.isConflict)) {
			throw error;
		}
		// The lease has expired, or another process holds the run's current one.
		const next = await startAgain();
		return next === "completed" || finish(next);
	}
}

/**
 * Makes the service show a snapshot, however often it's called. A run is completed once and for
 * all, so content that comes back after another one needs a run of its own. Its operation is made
 * from the one before, so a repeat, or another machine, walks the same way to the same open run.
 */
async function sendSnapshot(
	service: SyncService,
	{ id, reviewId }: Pinned,
	firstOperation: string,
	content: SnapshotContent,
): Promise<void> {
	const { manifest, behaviorChanges, evidence, patterns } = content;
	const files = [
		...(behaviorChanges.length > 0 ? [artifactOf("behavior-change", behaviorChanges)] : []),
		...(evidence.length > 0 ? [artifactOf("evidence", evidence)] : []),
		...(patterns.length > 0 ? [artifactOf("pattern", patterns)] : []),
	];
	let isChecked = false;
	let refusedUploads = 0;
	let operationId = firstOperation;
	for (let runs = 0; runs < MAX_RUNS; runs += 1) {
		const start = () => startRun(service, id, operationId);
		const run = await start();
		if (run === "completed") {
			if (!isChecked && (await isShown(service, reviewId, content))) {
				return;
			}
			isChecked = true;
		} else if (await finishRun(service, run, start, { manifest, files })) {
			return;
		} else {
			// The run may have all the uploads it takes, from an operation that isn't ours.
			refusedUploads += 1;
			if (refusedUploads === MAX_REFUSED_UPLOADS) {
				throw new SyncServiceError(HTTP_BAD_REQUEST);
			}
		}
		operationId = runOperationOf(operationId);
	}
	throw new SyncServiceError(HTTP_CONFLICT);
}

/** Whether an unsent action is on a review. Marks that name none can be on any. */
const isOn = (reviewId: string, action: PendingAction): boolean =>
	action.kind === "event"
		? action.event.reviewId === reviewId
		: action.marks.length === 0 || action.marks.some((mark) => mark.reviewId === reviewId);

/** What an item is made of before any sync has seen it. */
type PendingEntries = Awaited<ReturnType<PendingLog["list"]>>;

/** Every unsent action of a review as an item, oldest first, then the entries nobody can read. */
export const pendingItems = (
	reviewId: string,
	{ actions, unreadable }: PendingEntries,
): Array<Item> => [
	...actions
		.filter((action) => isOn(reviewId, action))
		.map(({ kind, operationId }): Item => {
			const item = { kind: "event", id: operationId } as const;
			return kind === "marks"
				? { ...item, state: "failed", reason: "marks-only" }
				: { ...item, state: "pending" };
		}),
	...[...unreadable.keys()].map((index): Item => ({
		kind: "event",
		id: `unreadable-${index + 1}`,
		state: "failed",
		reason: "unreadable",
	})),
];

/** An unsent event and the item that says where it stands. */
interface Unsent {
	event: ReviewEvent;
	item: Item;
}

/** What of a review may leave the machine, and by which policy. */
interface Projection {
	policy: DataPolicy;
	withheld: Array<Withheld>;
	scope: EventScope;
}

/** Applies the stricter of both policies to a review. */
export async function projectReview(
	{ manifest, behaviorChanges, evidence, patterns }: LocalReview,
	pinned: Pinned,
	localPolicy: unknown,
): Promise<Projection | { failed: Unsendable | "not-on-pull-request" }> {
	if (!isPinned(manifest.comparison, pinned.comparison)) {
		return { failed: "not-on-pull-request" };
	}
	const policy = stricterPolicy(pinned.policy, localPolicy);
	const local = { manifest, behaviorChanges, evidence, patterns };
	const fileIds = fileIdsOf(manifest, pinned.comparison);
	const projected = await projectSnapshot(local, pinned.comparison, policy, fileIds);
	if ("failed" in projected) {
		return projected;
	}
	const { withheld, ...sent } = projected;
	const evidenceIds = evidenceIdsOf(evidence, pinned.comparison, fileIds);
	return { policy, withheld, scope: { local, sent, fileIds, evidenceIds } };
}

/**
 * What a sync of the review would send it under and without, with no request: the same policy and
 * the same list that `syncReview` goes by. Or why it would send nothing.
 */
export async function previewSync({
	pinned,
	localPolicy,
	review,
}: {
	pinned: Pinned;
	localPolicy: unknown;
	review: LocalReview;
}): Promise<
	Pick<Projection, "policy" | "withheld"> | { failed: Unsendable | "not-on-pull-request" }
> {
	const projection = await projectReview(review, pinned, localPolicy);
	if ("failed" in projection) {
		return projection;
	}
	const { policy, withheld } = projection;
	return { policy, withheld };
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
 * @param sent The `sent` of an earlier result. While the review is the same, only its events are
 * sent, so two people who share one pull request don't replace each other's report on every action.
 * @param onChange Called with each item at first, and again whenever it changes.
 */
export async function syncReview({
	service,
	pinned,
	localPolicy,
	accountId,
	review,
	pending,
	sent: before,
	onChange,
}: {
	service: SyncService;
	pinned: Pinned | undefined;
	localPolicy: unknown;
	/** The signed-in account, as the service names it. */
	accountId: string;
	review: LocalReview;
	pending: PendingLog;
	sent?: SentSnapshot;
	onChange?: (item: Item) => void;
}): Promise<SyncResult> {
	const change = (item: Item, fields: Partial<Item>) => {
		Object.assign(item, fields);
		onChange?.({ ...item });
	};

	const { reviewId, manifest } = review;
	const { comparison } = manifest;
	const entries = await pending.list();
	const snapshot: Item = { kind: "snapshot", id: manifest.snapshotId, state: "pending" };
	const events = pendingItems(reviewId, entries);
	const items = [snapshot, ...events];
	for (const item of items) {
		change(item, {});
	}
	if (pinned === undefined) {
		return { items, signInNeeded: false };
	}

	const isSamePin = isPinned(comparison, pinned.comparison);
	const sentAs = isSamePin ? [comparison.id, pinned.comparison.id] : [pinned.comparison.id];
	const eventsById = new Map(
		entries.actions.flatMap((action) =>
			action.kind === "event" ? [[action.operationId, action.event] as const] : [],
		),
	);
	const onPullRequest: Array<Unsent> = [];
	for (const item of events) {
		const event = eventsById.get(item.id);
		if (event === undefined || item.state !== "pending") {
			continue;
		}
		if (sentAs.includes(event.comparisonId)) {
			onPullRequest.push({ event, item });
		} else {
			change(item, { state: "restricted", reason: "not-on-pull-request" });
		}
	}

	const projection = await projectReview(review, pinned, localPolicy);
	if ("failed" in projection) {
		const { failed } = projection;
		change(snapshot, {
			state: failed === "not-on-pull-request" ? "restricted" : "failed",
			reason: failed,
		});
		return { items, signInNeeded: false };
	}
	const { policy, withheld, scope } = projection;
	if (withheld.length > 0) {
		change(snapshot, { withheld });
	}

	const operationId = runOperationOf(
		pinned.id,
		scope.sent.manifest.snapshotId,
		policy,
		PROJECTION_VERSION,
		artifactOf("behavior-change", scope.sent.behaviorChanges).digest,
		artifactOf("evidence", scope.sent.evidence).digest,
		artifactOf("pattern", scope.sent.patterns).digest,
		scope.sent.manifest.patternSearch ?? "",
	);
	let sent: SentSnapshot | undefined;
	try {
		if (before?.operationId !== operationId) {
			const refusal = await refusalIn(sendSnapshot(service, pinned, operationId, scope.sent));
			if (refusal !== undefined) {
				change(snapshot, { state: "failed", reason: refusal });
				return { items, signInNeeded: false };
			}
		}
		sent = { operationId };
		change(snapshot, { state: "synced" });
		await sendEvents(onPullRequest, {
			service,
			reviewId: pinned.reviewId,
			accountId,
			scope,
			pending,
			change,
		});
	} catch (error) {
		if (!(error instanceof SyncServiceError)) {
			throw error;
		}
		const { signInNeeded, retryAfter } = error;
		return {
			items,
			signInNeeded,
			...(retryAfter !== undefined && { retryAfter }),
			...(sent && { sent }),
		};
	}
	return { items, signInNeeded: false, sent };
}

/** Sends events until one can't be sent now, which the error it throws says. */
async function sendEvents(
	unsent: Array<Unsent>,
	{
		service,
		reviewId,
		accountId,
		scope,
		pending,
		change,
	}: {
		service: SyncService;
		/** The review's ID on the service. */
		reviewId: string;
		accountId: string;
		scope: EventScope;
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
	let taken: Promise<boolean> | undefined;
	/** Whether the service takes the marks of groups. One that refuses the question doesn't. */
	const takesGroups = (): Promise<boolean> =>
		(taken ??= takesGroupMarks(service).catch((error: unknown) => {
			if (error instanceof SyncServiceError && refusalOf(error) !== undefined) {
				return false;
			}
			throw error;
		}));
	const settle = async ({ event: { actorId, operationId }, item }: Unsent) => {
		await pending.acknowledge({ actorId, operationId });
		change(item, { state: "synced" });
	};

	const standing = new Set(
		notesOf(unsent.map(({ event }) => event)).comments.map((comment) => comment.id),
	);
	/** The comments the service doesn't have, and what that makes of an action on one. */
	const missing = new Map<string, Pick<Item, "state" | "reason">>();
	const groups = heldGroups<Pick<Item, "state" | "reason">>(scope.local.patterns);

	for (const entry of unsent) {
		const { event, item } = entry;
		const { action } = event;
		const outcome =
			"commentId" in action ? missing.get(action.commentId) : groups.waitOf(event);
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
			groups.hold(event, { state, reason });
			change(item, { state, reason });
		};

		const projected = await projectEvent(event, scope);
		if ("restricted" in projected) {
			if (projected.restricted === "group-not-in-snapshot" && (await wasReceived(event))) {
				await settle(entry);
				continue;
			}
			keep("restricted", projected.restricted);
			continue;
		}
		if ("failed" in projected) {
			keep("failed", projected.failed);
			continue;
		}
		const isOnGroup = action.kind === "mark-group" || action.kind === "undo-group";
		if (isOnGroup && !(await takesGroups())) {
			keep("restricted", "groups-not-taken");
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
