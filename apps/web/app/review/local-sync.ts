import type { EventsAnswer } from "@mergemap/api";
import type { ReviewAction, ReviewEvent } from "@mergemap/contracts";
import { isReplacedDecision } from "@mergemap/review";
import { computed, ref, shallowRef } from "vue";

import { isRefusedAs } from "./answered";
import type { LocalReason, LocalSync } from "./local-routes";
import { isReadOnly } from "./opened";
import type { Review, ReviewSync, SyncItem } from "./provider";

/** How long the page waits before it asks again about what the command still sends. */
const POLL_MS = 5000;
/** How long the page waits before it has the command read from the service again. */
const SYNC_MS = 30_000;

const secret = (what: string): string =>
	`The text looks like it holds ${what}, so it stays on this machine.`;
const unusable = "Mergemap can't send it as it was saved. Run mergemap again.";

/** What the page says about each reason of the command's sync. */
const reasonTexts: Record<LocalReason, string> = {
	"not-on-pull-request":
		"The base and the head of this review aren't the pull request's. Push your commits, then run mergemap again.",
	"removed-before-sync": "The comment was removed before it was sent, so it stays on this machine.",
	"comment-not-synced": "It's about a comment that Mergemap doesn't have.",
	"finding-not-synced":
		"It's about a finding that Mergemap doesn't have, so it stays on this machine.",
	"too-long": "The text is too long to send, so it stays on this machine.",
	"holds-a-private-key": secret("a private key"),
	"holds-an-access-token": secret("an access token"),
	"holds-a-credential-in-an-address": secret("a password in an address"),
	"holds-an-authorization-header": secret("an authorization header"),
	"holds-a-password": secret("a password"),
	"holds-a-secret": secret("a secret"),
	"unusable-snapshot": unusable,
	"unusable-id": unusable,
	"file-not-in-snapshot": "It's about a file that this review doesn't have.",
	"groups-not-taken":
		"The service can't take the marks of a group yet, so they stay on this machine.",
	"group-not-in-snapshot":
		"It's about a group that this review doesn't have as it was, so it stays on this machine.",
	"newer-snapshot": "Mergemap has a newer revision of this review. Run mergemap again.",
	conflict:
		"Another Mergemap is sending this review at the same time. This one tries again by itself.",
	"no-access": "Your account can't reach this review on Mergemap.",
	"incompatible-version":
		"Mergemap has another version than this command, so it can't take the review. Update the older one, then run mergemap again.",
	refused: "Mergemap refused it.",
	"marks-only": "These marks were saved in a way that can't be sent.",
	unreadable: "It can't be read on this machine anymore.",
	"for-latest-run": "The latest mergemap run sends this.",
};

/** How to get a text shared that was held back, by what the reviewer did with it. */
const howToShare: Partial<Record<ReviewAction["kind"], string>> = {
	"add-comment":
		"To share the comment, remove it and write it again without that text. If it holds no secret, use other words.",
	decide:
		"To share the decision, update it without that text. If it holds no secret, use other words.",
};

/** Why an item isn't synced, and what to do about it when its text was held back. */
function reasonText(
	reason: LocalReason,
	action: ReviewAction | undefined,
	isReplaced: boolean,
): string {
	const advice =
		reason.startsWith("holds-") && action && !isReplaced ? howToShare[action.kind] : undefined;
	return [reasonTexts[reason], advice].filter(Boolean).join(" ");
}

/** Whether the command still tries to send it. After a conflict it does, though the item failed. */
const isUnsettled = ({ state, reason }: LocalSync["items"][number]): boolean =>
	state === "pending" || reason === "conflict";

/** What tells whether someone looks at the page. */
export interface Watched {
	isVisible(): boolean;
	/** Takes what to call when someone comes back to the page. */
	onWake(wake: () => void): void;
}

interface Asks {
	sync(): Promise<LocalSync>;
	/** Has the command sync first. */
	syncNow(): Promise<LocalSync>;
	/** Reads the open review's work again. */
	readAgain(): Promise<void>;
	events(reviewId: string, after: number): Promise<EventsAnswer>;
}

/**
 * Where the reviewer's work stands with the service, as the `mergemap` command says. The command
 * sends by itself, so nothing here can be sent again or discarded. It reads from the service when the
 * page asks: as it opens, when someone comes back to it, and every so often while it's visible.
 */
export function localSync(asks: Asks, page: Watched) {
	const open = shallowRef<{ reviewId: string; snapshotId: string; isReadOnly: boolean }>();
	/** What the run serves as the latest, as the command said since the review was opened. */
	const latest = shallowRef<LocalSync["latest"]>();
	/** Whether the command refused a write as out of date, and hasn't said since where the review is. */
	const isRefused = ref(false);
	/** What the command said last. Nothing while it shares nothing. */
	const standing = shallowRef<LocalSync>();
	/** What each operation did, so that an item can say so. */
	const actions = shallowRef<ReadonlyMap<string, ReviewEvent>>(new Map());
	/** The last event that was read of each review. */
	const cursors = new Map<string, number>();
	/** The items no event explains, which aren't looked up again. */
	const strangers = new Set<string>();
	/** A command from before the sync has no route for it, and won't get one while it runs. */
	const isSyncing = ref(true);
	let isAsking = false;
	let isSyncingNow = false;
	/** Whether the command has to sync as soon as it's known to share the review. */
	let isDue = false;
	/** How often something happened here, so an answer from before the last time may not have it. */
	let happened = 0;
	/** The last event that came back, as far as the page shows it. */
	let takenIn: number | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let syncTimer: ReturnType<typeof setTimeout> | undefined;

	/**
	 * Reads the events after a sequence. They go after the earlier ones, and before what was saved
	 * meanwhile.
	 */
	async function learn(reviewId: string, after: number): Promise<void> {
		const { events, cursor } = await asks.events(reviewId, after);
		cursors.set(reviewId, cursor);
		const read = new Map(events.map((event) => [event.operationId, event]));
		const others = [...actions.value].filter(([operationId]) => !read.has(operationId));
		const isEarlier = ([, { sequence }]: (typeof others)[number]) => sequence <= after;
		actions.value = new Map([
			...others.filter(isEarlier),
			...read,
			...others.filter((known) => !isEarlier(known)),
		]);
	}

	/** Looks up what the items are that another page or an earlier one made. */
	async function explain({ items }: LocalSync): Promise<void> {
		const unknown = items.filter(
			({ kind, id }) => kind === "event" && !actions.value.has(id) && !strangers.has(id),
		);
		if (open.value === undefined || unknown.length === 0) {
			return;
		}
		const { reviewId } = open.value;
		try {
			await learn(reviewId, cursors.get(reviewId) ?? 0);
		} catch {
			// Not swallowed: the items show without a name, and the next answer looks them up again.
			return;
		}
		for (const { id } of unknown) {
			if (!actions.value.has(id)) {
				strangers.add(id);
			}
		}
	}

	/** Reads the work again when some of it came back from the service since. */
	async function follow(now: LocalSync["takenIn"]): Promise<void> {
		const on = open.value;
		if (on === undefined || now === takenIn) {
			return;
		}
		try {
			// From the start, since what came back can have its place before what is known.
			await learn(on.reviewId, 0);
			await asks.readAgain();
			if (open.value === on) {
				takenIn = now;
			}
		} catch {
			// Not swallowed: `takenIn` stays as it was, so the next answer reads it all again.
		}
	}

	/** Takes an answer in, and says whether it still held by then. */
	async function take(asking: Promise<LocalSync>): Promise<boolean> {
		const at = happened;
		const answer = await asking;
		await explain(answer);
		await follow(answer.takenIn);
		if (at === happened) {
			standing.value = answer.isSharing ? answer : undefined;
			latest.value = answer.latest;
			isRefused.value = false;
		}
		return at === happened;
	}

	/** Has the command sync now, and again after a while for as long as someone looks. */
	async function syncNow(): Promise<void> {
		if (isSyncingNow || standing.value === undefined) {
			return;
		}
		isSyncingNow = true;
		isDue = false;
		clearTimeout(syncTimer);
		const before = takenIn;
		try {
			if (!(await take(asks.syncNow())) && takenIn !== before) {
				// What was read again shows with the next answer that holds.
				void ask();
			}
		} catch {
			// Not swallowed: nothing of the reviewer's is lost, and the page asks again below.
		}
		isSyncingNow = false;
		syncTimer = setTimeout(() => page.isVisible() && syncNow(), SYNC_MS);
		pollLater();
		if (isDue) {
			// Someone came back, or another review opened, while this one was on its way.
			void syncNow();
		}
	}

	/** Asks again after a while, for as long as something isn't settled. */
	function pollLater(): void {
		clearTimeout(timer);
		if (standing.value?.items.some(isUnsettled)) {
			timer = setTimeout(() => page.isVisible() && ask(), POLL_MS);
		}
	}

	/** Asks the command, and again for as long as something changes meanwhile. */
	async function ask(): Promise<void> {
		if (!isSyncing.value) {
			return;
		}
		happened += 1;
		if (isAsking) {
			return;
		}
		isAsking = true;
		clearTimeout(timer);
		let at: number;
		do {
			at = happened;
			try {
				await take(asks.sync());
			} catch (error) {
				// Not swallowed: what was pending stays so, and the reviewer's next action says what's wrong.
				if (isRefusedAs(error, "not_found")) {
					isSyncing.value = false;
					standing.value = undefined;
					break;
				}
			}
		} while (at !== happened);
		isAsking = false;
		pollLater();
		if (isDue) {
			void syncNow();
		}
	}
	function askAndSync(): void {
		isDue = true;
		void ask();
	}
	page.onWake(askAndSync);

	const sync: ReviewSync = {
		items: computed(() =>
			standing.value?.items.flatMap(({ kind, id, state, reason }): Array<SyncItem> => {
				if (state === "synced") {
					return [];
				}
				const known = actions.value.get(id);
				const snapshotId = kind === "snapshot" ? id : known?.snapshotId;
				const isReplaced = known !== undefined && isReplacedDecision(known, actions.value.values());
				return [
					{
						id,
						about:
							kind === "snapshot"
								? { kind: "report" }
								: known === undefined
									? { kind: "unknown" }
									: { kind: "action", action: known.action },
						state,
						reason: reason && reasonText(reason, known?.action, isReplaced),
						isElsewhere: snapshotId !== open.value?.snapshotId,
						...(isReplaced && { isReplaced }),
						canRetry: false,
						canDiscard: false,
					},
				];
			}),
		),
		signInNeeded: computed(() => standing.value?.signInNeeded === true),
		isBehind: computed(() => {
			if (open.value === undefined || open.value.isReadOnly) {
				return false;
			}
			const hasMoved =
				latest.value !== undefined &&
				(!latest.value.isCurrent || latest.value.snapshotId !== open.value.snapshotId);
			return isRefused.value || hasMoved;
		}),
		opensNewest: computed(() => latest.value?.isCurrent !== false),
	};

	return {
		sync,
		opened(review: Pick<Review, "id" | "manifest" | "history">): void {
			open.value = {
				reviewId: review.id,
				snapshotId: review.manifest.snapshotId,
				isReadOnly: isReadOnly(review),
			};
			latest.value = undefined;
			isRefused.value = false;
			takenIn = undefined;
			askAndSync();
		},
		/** The command refused a write, since the review isn't at the open snapshot any more. */
		refused(): void {
			isRefused.value = true;
			void ask();
		},
		/** Takes in what the command just saved, which no answer from before can call synced. */
		saved(event: ReviewEvent): void {
			actions.value = new Map([...actions.value, [event.operationId, event]]);
			if (standing.value?.items.every(({ id }) => id !== event.operationId)) {
				const item = { kind: "event", id: event.operationId, state: "pending" } as const;
				standing.value = { ...standing.value, items: [...standing.value.items, item] };
			}
			void ask();
		},
	};
}
