import { setTimeout as sleep } from "node:timers/promises";

import type { ReviewEvent } from "@mergemap/contracts";
import { isReplacedDecision } from "@mergemap/review";
import type { LocalStore, PendingAction, PendingLog, ReviewStore } from "@mergemap/sqlite";
import {
	isPinned,
	pendingItems,
	readBack,
	readHostedMarks,
	syncReview,
	SyncServiceError,
	unmarksElsewhere,
} from "@mergemap/sync";
import type {
	DataPolicy,
	Item,
	LocalReview,
	Pinned,
	Reason,
	SentSnapshot,
	SyncResult,
	SyncService,
} from "@mergemap/sync";

import { savedManifest, takeOffOn } from "./carry";
import { LOCAL } from "./local-host";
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
/** The service has no such cursor, as after it lost events. */
const HTTP_GONE = 410;

/** Another run moved the review on, and this wasn't done on the snapshot of the one that asks. */
const FOR_LATEST_RUN = "for-latest-run";

/** What the local page is told of a run's sharing. */
export interface LocalSync {
	isSharing: boolean;
	signInNeeded: boolean;
	/** The snapshot, and every action still in the pending log. Any other action is synced. */
	items: Array<Pick<Item, "kind" | "id" | "state"> & { reason?: Reason | typeof FOR_LATEST_RUN }>;
	/**
	 * Goes up when something came back and changed the reviewer's work. Another one than before means
	 * that a page has to read the work again. It's the sequence here of the last such event, and one
	 * more for each time that marks came back with no event.
	 */
	takenIn?: number;
}

/** Shares one review for as long as the command runs. */
export interface SyncLoop {
	/** Begins with a first sync. */
	start(): void;
	/** Something was submitted, so there is more to send. */
	changed(): void;
	/** Syncs now, and waits for the end of it. While one is to be tried again, that try does it. */
	syncNow(): Promise<void>;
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
	/** Where what the reviewer did on the service is kept, and which snapshot the review is at. */
	reviews: Pick<ReviewStore, "comparisons" | "cursor" | "takeIn" | "takeMarks" | "snapshotId">;
	/** The saved analyses, which say the files of an earlier comparison. */
	snapshots: Pick<LocalStore["snapshots"], "manifest">;
	/** Whether this run settled which marks carry to its comparison, as `moveReview` says. */
	areMarksRuledOn: boolean;
	/** Every event of the review, in the order that counts, also the ones that left `pending`. */
	events(): Promise<Array<ReviewEvent>>;
	say(line: string): void;
	/** Takes an unexpected error. */
	report(error: unknown): void;
	/** Shows what is withheld. It's awaited once, before anything of the review is sent. */
	announce(pinned: Pinned): Promise<void>;
}

/** What is shown of an item, which leaves out its long list of what is withheld. */
const shown = ({
	kind,
	id,
	state,
	reason,
}: LocalSync["items"][number]): LocalSync["items"][number] => ({
	kind,
	id,
	state,
	...(reason && { reason }),
});

/** Whether the snapshot can never be sent as it is, so there is nothing to try again. */
const isRefused = ({ state, reason }: Item): boolean =>
	state === "restricted" || (state === "failed" && reason !== "conflict");

/**
 * Sends a review and what is done on it, then takes in what the reviewer did on the service, one sync
 * at a time. A sync that fails on the way is tried again, after the time the service asks for or an
 * ever longer one.
 *
 * It sends no snapshot but the one it was given, and once another run moved the review on,
 * nothing done on another one, whose reviewer may have said no to sharing it.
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
	reviews,
	snapshots,
	areMarksRuledOn,
	events,
	say,
	report,
	announce,
}: SyncLoopOptions): SyncLoop {
	const scope = {
		reviewId: review.reviewId,
		reviewerId: LOCAL,
		comparisonId: review.manifest.comparison.id,
	};
	const takeOff = takeOffOn(review.reviewId, review);
	const snapshot: Item = { kind: "snapshot", id: review.manifest.snapshotId, state: "pending" };
	let pinned = given;
	let isAnnounced = false;
	let sent: SentSnapshot | undefined;
	let last: SyncResult = { items: [snapshot], signInNeeded: false };
	/** What was last said of the items that aren't on the service. */
	let told = "";
	let wasShared = false;
	let lastTakenIn: number | undefined;
	/** How often marks came back from the service with no event. */
	let marksTaken = 0;
	/** Whether the marks on the service are still to be read. */
	let areMarksDue = true;
	/** The sync under way, with any that follows it at once. */
	let running: Promise<void> | undefined;
	let isChanged = false;
	/** Nothing more is sent, by the command's end or since it can't be. */
	let isOver = false;
	let failures = 0;
	/** The next try, after a sync that failed on the way. */
	let retry: NodeJS.Timeout | undefined;

	/** The snapshot another run moved the review on to, or nothing while it's at this one. */
	async function laterSnapshotId(): Promise<string | undefined> {
		const current = await reviews.snapshotId(review.reviewId);
		return current === snapshot.id ? undefined : current;
	}
	/** Once the review moved on, this sends only what was done on its own snapshot. */
	const isForLatestRun = (later: string | undefined, action: PendingAction): boolean =>
		later !== undefined && action.kind === "event" && action.event.snapshotId !== snapshot.id;

	/** The pending log without what only the latest run may send. */
	const sendable: PendingLog = {
		acknowledge: (operation) => pending.acknowledge(operation),
		async list() {
			const { actions, unreadable } = await pending.list();
			// Asked after the list, so nothing in it can be from after a move this doesn't know of.
			const later = await laterSnapshotId();
			return { actions: actions.filter((action) => !isForLatestRun(later, action)), unreadable };
		},
	};

	/** A sync that never got to the service, as the result it stands for. */
	const waiting = async (error: SyncServiceError): Promise<SyncResult> => ({
		items: [
			error.signInNeeded || error.isPassing
				? snapshot
				: { ...snapshot, state: "failed", reason: "no-access" },
			...pendingItems(review.reviewId, await sendable.list()),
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
		return syncReview({ service, pinned, localPolicy, accountId, review, pending: sendable, sent });
	}

	/** The reviewer's unmarks among events on other comparisons, under the IDs they have here. */
	async function unmarksIn(on: Pinned, elsewhere: Array<ReviewEvent>): Promise<Array<ReviewEvent>> {
		const had = await reviews.comparisons(review.reviewId);
		const earlier = had.flatMap(({ snapshotId, comparison: { base, head } = {} }) =>
			base === undefined || head === undefined
				? []
				: [{ base, head, manifest: () => savedManifest(snapshots, snapshotId) }],
		);
		const knownIds = new Set((await events()).map(({ operationId }) => operationId));
		return unmarksElsewhere({ service, pinned: on, review, earlier, events: elsewhere, knownIds });
	}

	/**
	 * Takes in what the reviewer did on the service since the last time. Nobody else's work is theirs.
	 * Of what they did on another comparison, only an unmark counts here. The rest waits for the run
	 * that opens it.
	 */
	async function takeBack(on: Pinned): Promise<void> {
		const { manifest, patterns } = review;
		const read = (after: number) =>
			readBack({ service, pinned: on, localPolicy, accountId, review, after });
		const cursor = await reviews.cursor(scope, on.reviewId);
		let after = cursor;
		let answer: Awaited<ReturnType<typeof read>>;
		try {
			answer = await read(after);
		} catch (error) {
			if (after === 0 || !(error instanceof SyncServiceError) || error.status !== HTTP_GONE) {
				throw error;
			}
			after = 0;
			answer = await read(after);
		}
		if (answer.cursor === cursor && answer.events.length === 0) {
			return;
		}
		const own = answer.events.filter((event) => event.actorId === LOCAL);
		const isHere = (event: ReviewEvent) => event.comparisonId === scope.comparisonId;
		const elsewhere = own.filter((event) => !isHere(event));
		let taken = own.filter(isHere);
		if (elsewhere.length > 0) {
			areMarksDue = true;
			const unmarks = await unmarksIn(on, elsewhere);
			taken = [...taken, ...unmarks].sort((a, b) => a.sequence - b.sequence);
		}
		const given = { serviceReviewId: on.reviewId, after, events: taken, cursor: answer.cursor };
		const content = { files: manifest.files, patterns };
		lastTakenIn = (await reviews.takeIn(scope, given, content, takeOff)) ?? lastTakenIn;
	}

	/** Takes in the marks that the service carried to this comparison and that are missing here. */
	async function takeMarks(on: Pinned): Promise<void> {
		const hosted = await readHostedMarks({ service, pinned: on, localPolicy, accountId, review });
		if (await reviews.takeMarks(scope, hosted, areMarksRuledOn)) {
			marksTaken += 1;
		}
		areMarksDue = false;
	}

	/**
	 * Reads from the service once everything that can be sent is there, or what came back would cover
	 * newer work that still waits. Once the review moved on, the latest run reads.
	 *
	 * @returns Why it couldn't be read.
	 */
	async function readAfter({
		items,
		signInNeeded,
	}: SyncResult): Promise<SyncServiceError | undefined> {
		const isThere = items[0]?.state === "synced" && !items.some(({ state }) => state === "pending");
		if (
			pinned === undefined ||
			signInNeeded ||
			!isThere ||
			(await laterSnapshotId()) !== undefined
		) {
			return undefined;
		}
		try {
			await takeBack(pinned);
			if (areMarksDue) {
				await takeMarks(pinned);
			}
			return undefined;
		} catch (error) {
			if (error instanceof SyncServiceError) {
				return error;
			}
			throw error;
		}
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
	function plan(
		{ items, signInNeeded, retryAfter }: SyncResult,
		unread: SyncServiceError | undefined,
	): void {
		const [first] = items;
		if (signInNeeded || (first !== undefined && isRefused(first))) {
			isOver = true;
			return;
		}
		const isWaiting =
			first?.reason === "conflict" || items.some(({ state }) => state === "pending");
		if (!isWaiting && !unread?.isPassing) {
			failures = 0;
			return;
		}
		again(retryAfter ?? unread?.retryAfter);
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
				const result = await sync();
				last = result;
				({ sent } = result);
				const unread = await readAfter(result);
				// The loop goes on, so the next thing to send is what the terminal says it of.
				last = { ...result, signInNeeded: result.signInNeeded || unread?.signInNeeded === true };
				await tell(result);
				plan(result, unread);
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
	async function itemsNow(): Promise<LocalSync["items"]> {
		const learned = new Map(last.items.map((item) => [item.id, item]));
		const entries = await pending.list();
		const later = await laterSnapshotId();
		const forLatestRun = new Set(
			entries.actions
				.filter((action) => isForLatestRun(later, action))
				.map(({ operationId }) => operationId),
		);
		return [
			last.items[0] ?? snapshot,
			...pendingItems(review.reviewId, entries).map((item) => {
				if (forLatestRun.has(item.id)) {
					return { ...item, reason: FOR_LATEST_RUN } as const;
				}
				const known = learned.get(item.id);
				return known === undefined || known.state === "synced" ? item : known;
			}),
		];
	}

	return {
		start: run,
		changed: run,
		async syncNow() {
			run();
			await running;
		},
		state: async () => ({
			isSharing: true,
			signInNeeded: last.signInNeeded,
			items: (await itemsNow()).map(shown),
			...((lastTakenIn !== undefined || marksTaken > 0) && {
				takenIn: (lastTakenIn ?? 0) + marksTaken,
			}),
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
