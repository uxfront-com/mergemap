import { setTimeout as sleep } from "node:timers/promises";

import type { ReviewEvent } from "@mergemap/contracts";
import { isReplacedDecision } from "@mergemap/review";
import type { PendingLog } from "@mergemap/sqlite";
import { isPinned, pendingItems, syncReview, SyncServiceError } from "@mergemap/sync";
import type {
	DataPolicy,
	Item,
	LocalReview,
	Pinned,
	SentSnapshot,
	SyncResult,
	SyncService,
} from "@mergemap/sync";

import {
	caughtUpLine,
	problemLines,
	sharedLine,
	unsharedAtTheEnd,
	waitingAtTheEnd,
} from "./share-words";
import type { HeldBack } from "./share-words";

const MS_PER_SECOND = 1000;
const FIRST_RETRY_S = 30;
const LONGEST_RETRY_S = 5 * 60;
/** How long the end of the command waits for the request under way. */
const LAST_WAIT_MS = 3000;

/** What the local page is told of a run's sharing. */
export interface LocalSync {
	isSharing: boolean;
	signInNeeded: boolean;
	/** The snapshot, and every action still in the pending log. Any other action is synced. */
	items: Array<Pick<Item, "kind" | "id" | "state" | "reason">>;
}

/** Shares one review for as long as the command runs. */
export interface SyncLoop {
	/** Begins with a first sync. */
	start(): void;
	/** Something was submitted, so there is more to send. */
	changed(): void;
	state(): Promise<LocalSync>;
	/** Waits a moment for the request under way, and says what is left for the next run. */
	stop(): Promise<void>;
}

export interface SyncLoopOptions {
	service: SyncService;
	/** The pull request as it's pinned already. Without it, the loop pins it first. */
	pinned?: Pinned;
	pin(): Promise<Pinned>;
	/** Whether the pull request was on this review's commits when it was last pinned. */
	isKnown: boolean;
	localPolicy: DataPolicy;
	accountId: string;
	review: LocalReview;
	pending: PendingLog;
	/** Every event of the review, also the ones that were sent and left `pending`. */
	events(): Promise<Array<ReviewEvent>>;
	say(line: string): void;
	/** Takes an unexpected error. */
	report(error: unknown): void;
	/** Shows what is withheld. It's awaited once, before anything of the review is sent. */
	announce(pinned: Pinned): Promise<void>;
}

/** What is shown of an item, which leaves out its long list of what is withheld. */
const shown = ({ kind, id, state, reason }: Item): LocalSync["items"][number] => ({
	kind,
	id,
	state,
	...(reason && { reason }),
});

/** Whether the snapshot can never be sent as it is, so there is nothing to try again. */
const isRefused = ({ state, reason }: Item): boolean =>
	state === "restricted" || (state === "failed" && reason !== "conflict");

/**
 * Sends a review and what is done on it, one sync at a time. A sync that fails on the way is tried
 * again, after the time the service asks for or an ever longer one.
 */
export function syncLoop({
	service,
	pinned: given,
	pin,
	isKnown: wasKnown,
	localPolicy,
	accountId,
	review,
	pending,
	events,
	say,
	report,
	announce,
}: SyncLoopOptions): SyncLoop {
	const snapshot: Item = { kind: "snapshot", id: review.manifest.snapshotId, state: "pending" };
	let pinned = given;
	let isAnnounced = false;
	let sent: SentSnapshot | undefined;
	let last: SyncResult = { items: [snapshot], signInNeeded: false };
	/** What was last said of the items that aren't on the service. */
	let told = "";
	let wasShared = false;
	/** The sync under way, with any that follows it at once. */
	let running: Promise<void> | undefined;
	let isChanged = false;
	/** Nothing more is sent, by the command's end or since it can't be. */
	let isOver = false;
	let failures = 0;
	/** The next try, after a sync that failed on the way. */
	let retry: NodeJS.Timeout | undefined;

	/** A sync that never got to the service, as the result it stands for. */
	const waiting = async (error: SyncServiceError): Promise<SyncResult> => ({
		items: [
			error.signInNeeded || error.isPassing
				? snapshot
				: { ...snapshot, state: "failed", reason: "no-access" },
			...pendingItems(review.reviewId, await pending.list()),
		],
		signInNeeded: error.signInNeeded,
		...(error.retryAfter !== undefined && { retryAfter: error.retryAfter }),
	});

	async function sync(): Promise<SyncResult> {
		if (pinned === undefined) {
			try {
				pinned = await pin();
			} catch (error) {
				if (error instanceof SyncServiceError) {
					return waiting(error);
				}
				throw error;
			}
		}
		if (!isAnnounced) {
			await announce(pinned);
			isAnnounced = true;
		}
		return syncReview({ service, pinned, localPolicy, accountId, review, pending, sent });
	}

	/** The kinds of what is held back for its text. A decision that was made again needs nothing. */
	async function heldBackIn(items: Array<Item>): Promise<Set<HeldBack>> {
		const ids = new Set(
			items.flatMap(({ id, reason }) => (reason?.startsWith("holds-") ? id : [])),
		);
		if (ids.size === 0) {
			return new Set();
		}
		const made = await events();
		return new Set(
			made.flatMap((event) => {
				const { operationId, action } = event;
				return ids.has(operationId) &&
					(action.kind === "add-comment" || action.kind === "decide") &&
					!isReplacedDecision(event, made)
					? action.kind
					: [];
			}),
		);
	}

	async function tell({ items, signInNeeded }: SyncResult): Promise<void> {
		const [first] = items;
		if (first?.state === "synced" && !wasShared) {
			wasShared = true;
			say(sharedLine);
		}
		const wait = signInNeeded
			? "sign-in"
			: first !== undefined && isRefused(first)
				? "unsent"
				: "unreachable";
		const lines = problemLines(items, wait, await heldBackIn(items));
		const text = lines.join("\n");
		if (text === told) {
			return;
		}
		const hadPending = told !== "";
		told = text;
		if (text !== "") {
			say(text);
		} else if (hadPending) {
			say(caughtUpLine);
		}
	}

	/** Tries again later, unless there is nothing to wait for. */
	function plan({ items, signInNeeded, retryAfter }: SyncResult): void {
		const [first] = items;
		if (signInNeeded || (first !== undefined && isRefused(first))) {
			isOver = true;
			return;
		}
		const isWaiting =
			first?.reason === "conflict" || items.some(({ state }) => state === "pending");
		if (!isWaiting) {
			failures = 0;
			return;
		}
		again(retryAfter);
	}

	function again(retryAfter?: number): void {
		const seconds = Math.min(FIRST_RETRY_S * 2 ** failures, LONGEST_RETRY_S);
		failures += 1;
		retry = setTimeout(
			() => {
				retry = undefined;
				run();
			},
			(retryAfter ?? seconds) * MS_PER_SECOND,
		);
	}

	async function syncUntilDone(): Promise<void> {
		do {
			isChanged = false;
			try {
				last = await sync();
				({ sent } = last);
				await tell(last);
				plan(last);
			} catch (error) {
				if (isOver) {
					// The store was closed under it, at the command's end.
					return;
				}
				report(error);
				again();
			}
		} while (isChanged && !isOver && retry === undefined);
	}

	function run(): void {
		isChanged = true;
		if (isOver || retry !== undefined) {
			// The next try sends whatever is there by then.
			return;
		}
		running ??= syncUntilDone().finally(() => {
			running = undefined;
		});
	}

	/** Where each item stands now: what the log holds, with what the last sync learned of it. */
	async function itemsNow(): Promise<Array<Item>> {
		const learned = new Map(last.items.map((item) => [item.id, item]));
		return [
			last.items[0] ?? snapshot,
			...pendingItems(review.reviewId, await pending.list()).map((item) => {
				const known = learned.get(item.id);
				return known === undefined || known.state === "synced" ? item : known;
			}),
		];
	}

	return {
		start: run,
		changed: run,
		state: async () => ({
			isSharing: true,
			signInNeeded: last.signInNeeded,
			items: (await itemsNow()).map(shown),
		}),
		async stop() {
			await Promise.race([running, sleep(LAST_WAIT_MS)]);
			isOver = true;
			clearTimeout(retry);
			const [first, ...actions] = await itemsNow();
			const isKnown =
				pinned === undefined ? wasKnown : isPinned(review.manifest.comparison, pinned.comparison);
			const left = actions.filter(({ state }) => state === "pending").length;
			if (first?.state === "pending") {
				say(unsharedAtTheEnd(isKnown));
			}
			if (left > 0) {
				say(waitingAtTheEnd(left, isKnown));
			}
		},
	};
}
