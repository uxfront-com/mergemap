import type { EventsAnswer } from "@mergemap/api";
import type { ReviewAction, ReviewEvent } from "@mergemap/contracts";
import type { Reason } from "@mergemap/sync";
import { computed, ref, shallowRef } from "vue";

import { isRefusedAs } from "./answered";
import type { LocalSync } from "./local-routes";
import type { Review, ReviewSync, SyncItem } from "./provider";

/** How long the page waits before it asks again about what the command still sends. */
const POLL_MS = 5000;

const secret = (what: string): string =>
	`The text looks like it holds ${what}, so it stays on this machine.`;
const unusable = "Mergemap can't send it as it was saved. Run mergemap again.";

/** What the page says about each reason of the command's sync. */
const reasonTexts: Record<Reason, string> = {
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
	"group-not-sendable": "The marks of a group can't be sent yet, so they stay on this machine.",
	"newer-snapshot": "Mergemap has a newer revision of this review. Run mergemap again.",
	conflict:
		"Another Mergemap is sending this review at the same time. This one tries again by itself.",
	"no-access": "Your account can't reach this review on Mergemap.",
	"incompatible-version":
		"Mergemap has another version than this command, so it can't take the review. Update the older one, then run mergemap again.",
	refused: "Mergemap refused it.",
	"marks-only": "These marks were saved in a way that can't be sent.",
	unreadable: "It can't be read on this machine anymore.",
};

/** How to get a text shared that was held back, by what the reviewer did with it. */
const howToShare: Partial<Record<ReviewAction["kind"], string>> = {
	"add-comment":
		"To share the comment, remove it and write it again without that text. If it holds no secret, use other words.",
	decide:
		"To share the decision, update it without that text. If it holds no secret, use other words.",
};

/** Why an item isn't synced, and what to do about it when its text was held back. */
function reasonText(reason: Reason, action: ReviewAction | undefined, isReplaced: boolean): string {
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
	events(reviewId: string, after: number): Promise<EventsAnswer>;
}

/**
 * Where the reviewer's work stands with the service, as the `mergemap` command says. The command
 * sends by itself, so nothing here can be sent again or discarded.
 */
export function localSync(asks: Asks, page: Watched) {
	const open = shallowRef<{ reviewId: string; snapshotId: string }>();
	/** What the command said last. Nothing while it shares nothing. */
	const standing = shallowRef<LocalSync>();
	/** What each operation did, so that an item can say so. */
	const actions = shallowRef<ReadonlyMap<string, ReviewEvent>>(new Map());
	const cursors = new Map<string, number>();
	/** The items no event explains, which aren't looked up again. */
	const strangers = new Set<string>();
	/** A command from before the sync has no route for it, and won't get one while it runs. */
	const isSyncing = ref(true);
	let isAsking = false;
	/** Something happened since the running question was asked, so its answer may not have it. */
	let isStale = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const know = (made: Array<ReviewEvent>) => {
		actions.value = new Map([
			...actions.value,
			...made.map((event) => [event.operationId, event] as const),
		]);
	};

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
			const { events, cursor } = await asks.events(reviewId, cursors.get(reviewId) ?? 0);
			cursors.set(reviewId, cursor);
			know(events);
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

	/** Asks the command, and again for as long as something changes meanwhile. */
	async function ask(): Promise<void> {
		if (!isSyncing.value) {
			return;
		}
		isStale = true;
		if (isAsking) {
			return;
		}
		isAsking = true;
		clearTimeout(timer);
		while (isStale) {
			isStale = false;
			try {
				const answer = await asks.sync();
				await explain(answer);
				if (!isStale) {
					standing.value = answer.isSharing ? answer : undefined;
				}
			} catch (error) {
				// Not swallowed: what was pending stays so, and the reviewer's next action says what's wrong.
				if (isRefusedAs(error, "not_found")) {
					isSyncing.value = false;
					standing.value = undefined;
					break;
				}
			}
		}
		isAsking = false;
		if (standing.value?.items.some(isUnsettled)) {
			timer = setTimeout(() => page.isVisible() && ask(), POLL_MS);
		}
	}
	page.onWake(() => void ask());

	/** Whether the reviewer decided again since, on the same snapshot. */
	const isReplacedDecision = ({ action, snapshotId, sequence }: ReviewEvent): boolean =>
		action.kind === "decide" &&
		[...actions.value.values()].some(
			(later) =>
				later.action.kind === "decide" &&
				later.snapshotId === snapshotId &&
				later.sequence > sequence,
		);

	const sync: ReviewSync = {
		items: computed(() =>
			standing.value?.items.flatMap(({ kind, id, state, reason }): Array<SyncItem> => {
				if (state === "synced") {
					return [];
				}
				const known = actions.value.get(id);
				const snapshotId = kind === "snapshot" ? id : known?.snapshotId;
				const isReplaced = known !== undefined && isReplacedDecision(known);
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
	};

	return {
		sync,
		opened({ id, manifest }: Pick<Review, "id" | "manifest">): void {
			open.value = { reviewId: id, snapshotId: manifest.snapshotId };
			void ask();
		},
		/** Takes in what the command just saved, which no answer from before can call synced. */
		saved(event: ReviewEvent): void {
			know([event]);
			if (standing.value?.items.every(({ id }) => id !== event.operationId)) {
				const item = { kind: "event", id: event.operationId, state: "pending" } as const;
				standing.value = { ...standing.value, items: [...standing.value.items, item] };
			}
			void ask();
		},
	};
}
