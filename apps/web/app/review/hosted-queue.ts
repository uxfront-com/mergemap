import type { ReviewAnswer } from "@mergemap/api";
import { ReviewApiError } from "@mergemap/api/client";
import type { ReviewClient } from "@mergemap/api/client";
import type { ReviewAction } from "@mergemap/contracts";
import { stricterPolicy } from "@mergemap/sync/policy";
import type { DataPolicy } from "@mergemap/sync/policy";

import { isRefusedAs } from "./answered";
import type { Lock } from "./browser-store";
import type { ActionRow, Failure, HostedStore, Owner } from "./hosted-store";

const HTTP_UNAUTHORIZED = 401;
const HTTP_TOO_MANY = 429;
const HTTP_SERVER_ERROR = 500;

/** The first wait after a request that got no answer. Each try that the queue makes doubles it. */
const FIRST_WAIT_MS = 5000;
const LONGEST_WAIT_MS = 60_000;

/** What a review is at, as the service last said. */
interface Current {
	snapshotId: string;
	comparisonId: string;
	policy: DataPolicy;
}

/** Where an action is made. */
type At = Pick<Current, "snapshotId" | "comparisonId">;

const currentOf = ({ manifest, binding }: ReviewAnswer): Current => ({
	snapshotId: manifest.snapshotId,
	comparisonId: manifest.comparison.id,
	// One that is missing or unknown counts as the strictest.
	policy: stricterPolicy(binding?.policy, binding?.policy),
});

/** The session is another account's than the one whose work this is. */
class OtherAccountError extends Error {
	override readonly name = "OtherAccountError";
}

/** What the queue tells the provider. */
export interface QueueEvents {
	/** The review's rows changed, here or in another tab. */
	changed(): void;
	/** The service has the action. It's called before the action's row goes. */
	settled(row: ActionRow): Promise<void>;
	/** The review was read again. */
	answered(answer: ReviewAnswer): void;
	/** The session ended, or it's there again. */
	signIn(isNeeded: boolean): void;
	/** The service has no such review for whoever is signed in now. */
	gone(): Promise<void>;
}

/** Sends one account's actions on one review, one after another. */
export interface ReviewQueue {
	/** Sends what an earlier page left. The answer the queue was made with is the check before it. */
	start(): void;
	add(at: At, operationId: string, action: ReviewAction): Promise<void>;
	/** Takes a comment back: one the service can't have goes with all its rows, and is never sent. */
	removeComment(at: At, operationId: string, commentId: string): Promise<void>;
	/**
	 * Takes a group's marks off, and says whether that has to be sent. Marks that the service can't
	 * have go with their row, and nothing is sent.
	 */
	undoGroup(at: At, operationId: string, batchId: string): Promise<boolean>;
	/** Sends a failed action again, on the report and under the policy of now. */
	retry(operationId: string): Promise<void>;
	discard(operationId: string): Promise<void>;
	/** Another tab changed the rows. This one only makes sure that they're sent if that tab closes. */
	noticed(): void;
	/** The connection or the page is back. */
	wake(): void;
	/** Sends nothing more. */
	stop(): void;
}

/** Whether an action is on a comment. */
export const isOnComment = ({ action }: ActionRow, commentId: string): boolean =>
	"commentId" in action && action.commentId === commentId;

/** Whether an action takes off the marks that a batch made. */
const isUndoOf = ({ action }: ActionRow, batchId: string): boolean =>
	action.kind === "undo-group" && action.batchId === batchId;

/** Whether both actions are on one finding, whose status is only what the later one says. */
const isSameFinding = (a: ReviewAction, b: ReviewAction): boolean =>
	"evidenceId" in a && "evidenceId" in b && a.evidenceId === b.evidenceId;

/** Whether both mark the same group, or both undo the same batch. */
const isSameGroup = (a: ReviewAction, b: ReviewAction): boolean =>
	("patternId" in a && "patternId" in b && a.patternId === b.patternId) ||
	("batchId" in a && "batchId" in b && a.batchId === b.batchId);

/**
 * Whether one action replaces what the other says: two decisions, or two actions on one finding, on
 * the mark of one file or on the marks of one group.
 */
function isSameSubject(a: ReviewAction, b: ReviewAction): boolean {
	if (isSameFinding(a, b) || isSameGroup(a, b)) {
		return true;
	}
	return "fileId" in a && "fileId" in b
		? a.fileId === b.fileId
		: a.kind === "decide" && b.kind === "decide";
}

/** What can be sent. A comment that failed holds back what was done to it since. */
function waitingIn(rows: Array<ActionRow>): Array<ActionRow> {
	const failed = new Set(
		rows.flatMap(({ action, failure }) =>
			failure !== undefined && action.kind === "add-comment" ? [action.commentId] : [],
		),
	);
	return rows.filter(
		({ action, failure }) =>
			failure === undefined && !("commentId" in action && failed.has(action.commentId)),
	);
}

/** Why an action may not be sent to the review as it is now, or nothing when it may. */
function failureOf(row: ActionRow, current: Current): Failure | undefined {
	if (row.comparisonId !== current.comparisonId) {
		return { kind: "other-revision" };
	}
	if (row.snapshotId !== current.snapshotId) {
		return { kind: "newer-report" };
	}
	// The policy of now has to let through all that the one it was written under did.
	return stricterPolicy(current.policy, row.policy) === row.policy
		? undefined
		: { kind: "stricter-policy" };
}

/**
 * Makes the queue. Every action is kept in the store before it's sent, and leaves it only once the
 * service has acknowledged it. After any request that failed, the review is read again before the
 * next send, and that one answer says whether the session, the access, the revision and the policy
 * still allow it.
 *
 * @param lock Shared by the browser's tabs, so one of them sends at a time.
 */
export function reviewQueue({
	client,
	store,
	lock,
	owner,
	answer: first,
	events,
}: {
	client: ReviewClient;
	store: HostedStore;
	lock: Lock;
	owner: Owner;
	/** The review as it was just read, which counts as the check before the first send. */
	answer: ReviewAnswer;
	events: QueueEvents;
}): ReviewQueue {
	const { accountId, reviewId } = owner;
	let current = currentOf(first);
	/** Whether nothing has failed since the review was last read. */
	let isChecked = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let wait = FIRST_WAIT_MS;
	/** Until when the service asked for no request. */
	let quietUntil = 0;
	let isRunning = false;
	/** Whether something came while the queue was running. */
	let isAgain = false;
	let isStopped = false;

	/** Reads the review again. Its one answer settles every check before a send. */
	async function check(): Promise<void> {
		const answer = await client.review(reviewId);
		if (answer.viewerId !== accountId) {
			throw new OtherAccountError("Another account is signed in.");
		}
		current = currentOf(answer);
		isChecked = true;
		events.signIn(false);
		events.answered(answer);
	}

	/** Keeps that a row may have been sent, if it's still there, and says whether it was. */
	async function willSend({ operationId }: ActionRow): Promise<boolean> {
		let isThere = false;
		await store.changeActions(owner, (rows) => {
			const row = rows.find((held) => held.operationId === operationId);
			isThere = row !== undefined;
			return row === undefined ? {} : { put: [{ ...row, isSent: true }] };
		});
		return isThere;
	}
	/** Keeps a row with why it failed. A group that is undone already goes, and its undo with it. */
	const fail = async (row: ActionRow, failure: Failure): Promise<void> => {
		await store.changeActions(owner, (rows) => {
			const held = rows.find(({ operationId }) => operationId === row.operationId);
			const undone = rows.filter((other) => isUndoOf(other, row.operationId));
			if (held === undefined) {
				return {};
			}
			return undone.length > 0
				? { remove: [held, ...undone] }
				: { put: [{ ...held, isSent: false, failure }] };
		});
		events.changed();
	};
	const settle = async (row: ActionRow): Promise<void> => {
		await events.settled(row);
		await store.changeActions(owner, () => ({ remove: [row] }));
		events.changed();
	};

	/** Fails what may no longer be sent, except for what arrived when its answer was lost. */
	async function hold(blocked: Array<{ row: ActionRow; failure: Failure }>): Promise<void> {
		const arrived = new Set<string>();
		if (blocked.some(({ row }) => row.isSent)) {
			const answer = await client.events(reviewId, 0);
			for (const { actorId, operationId } of answer.events) {
				if (actorId === accountId) {
					arrived.add(operationId);
				}
			}
		}
		for (const { row, failure } of blocked) {
			await (arrived.has(row.operationId) ? settle(row) : fail(row, failure));
		}
	}

	/** Sends one action, and gives why the service won't take it. Any other failure is thrown. */
	async function send(row: ActionRow): Promise<ReviewApiError | undefined> {
		const { operationId, snapshotId, action } = row;
		let answer;
		try {
			answer = await client.send(reviewId, { operationId, snapshotId, action });
		} catch (error) {
			const isRefusal =
				error instanceof ReviewApiError &&
				error.status < HTTP_SERVER_ERROR &&
				error.status !== HTTP_TOO_MANY &&
				!["unauthenticated", "not_found", "internal_error"].includes(error.code);
			if (!isRefusal) {
				throw error;
			}
			return error;
		}
		// Something between here and the service can answer in its place.
		if (answer?.event?.operationId !== operationId) {
			throw new TypeError("The answer acknowledges no action that was sent.");
		}
		if (answer.event.actorId !== accountId) {
			throw new OtherAccountError("Another account signed in, and this was sent as theirs.");
		}
		events.signIn(false);
		return undefined;
	}

	/** Sends what waits, until nothing does or a request fails. */
	async function sendAll(): Promise<void> {
		/** The action whose conflict made the queue read the review again. */
		let conflicting: string | undefined;
		while (!isStopped) {
			// Read again each time, since another tab may have sent or added some.
			const waiting = waitingIn(await store.actions(owner));
			const [row] = waiting;
			if (row === undefined) {
				return;
			}
			if (!isChecked) {
				await check();
			}
			const blocked = waiting.flatMap((held) => {
				const failure = failureOf(held, current);
				return failure === undefined ? [] : [{ row: held, failure }];
			});
			if (blocked.length > 0) {
				await hold(blocked);
				continue;
			}
			if (!(await willSend(row))) {
				continue;
			}
			const refusal = await send(row);
			if (refusal === undefined) {
				await settle(row);
			} else if (refusal.code === "conflict" && conflicting !== row.operationId) {
				conflicting = row.operationId;
				isChecked = false;
			} else {
				// The review is where it was, so a second conflict on a group is about the group itself.
				const isChanged = refusal.code === "conflict" && row.action.kind === "mark-group";
				await fail(
					row,
					isChanged ? { kind: "group-changed" } : { kind: "refused", message: refusal.message },
				);
			}
		}
	}

	function later(delay: number): void {
		if (timer === undefined && !isStopped) {
			timer = setTimeout(() => {
				timer = undefined;
				// Only a try of its own makes the next one later, and never what the reviewer does.
				wait = Math.min(wait * 2, LONGEST_WAIT_MS);
				void run();
			}, delay);
		}
	}

	/** Runs the queue, and never throws: what failed is what the reviewer sees as pending. */
	async function run(): Promise<void> {
		if (isRunning || isStopped) {
			isAgain = true;
			return;
		}
		const quiet = quietUntil - Date.now();
		if (quiet > 0) {
			later(quiet);
			return;
		}
		clearTimeout(timer);
		timer = undefined;
		isRunning = true;
		try {
			do {
				isAgain = false;
				await lock(`mergemap ${accountId} ${reviewId}`, sendAll);
			} while (isAgain);
			wait = FIRST_WAIT_MS;
		} catch (error) {
			// Whatever it was, the next send waits for a new check.
			isChecked = false;
			if (isRefusedAs(error, "not_found")) {
				await events.gone();
			} else if (
				error instanceof OtherAccountError ||
				(error instanceof ReviewApiError && error.status === HTTP_UNAUTHORIZED)
			) {
				events.signIn(true);
			} else {
				const asked = error instanceof ReviewApiError ? (error.retryAfter ?? 0) * 1000 : 0;
				quietUntil = Date.now() + asked;
				later(Math.max(asked, wait));
			}
		} finally {
			isRunning = false;
		}
	}

	async function changeAndRun(work: Parameters<HostedStore["changeActions"]>[1]): Promise<void> {
		await store.changeActions(owner, work);
		events.changed();
		void run();
	}
	/** An action's row, after every other one of the review. */
	const rowOf = (
		rows: Array<ActionRow>,
		{ snapshotId, comparisonId }: At,
		operationId: string,
		action: ReviewAction,
	): ActionRow => ({
		...owner,
		comparisonId,
		snapshotId,
		operationId,
		action,
		order: (rows.at(-1)?.order ?? 0) + 1,
		at: new Date().toISOString(),
		policy: current.policy,
		isSent: false,
	});
	return {
		start: () => void run(),
		add: (review, operationId, action) =>
			changeAndRun((rows) => ({
				put: [rowOf(rows, review, operationId, action)],
				// What the reviewer does over again takes the place of what failed before, and of what
				// was on its way to a finding.
				remove: rows.filter(
					(row) =>
						(row.failure !== undefined || (!row.isSent && isSameFinding(row.action, action))) &&
						row.comparisonId === review.comparisonId &&
						isSameSubject(row.action, action),
				),
			})),
		removeComment: (review, operationId, commentId) =>
			changeAndRun((rows) => {
				const own = rows.filter((row) => isOnComment(row, commentId));
				const added = own.find(({ action }) => action.kind === "add-comment");
				return added !== undefined && !added.isSent
					? { remove: own }
					: { put: [rowOf(rows, review, operationId, { kind: "remove-comment", commentId })] };
			}),
		async undoGroup(review, operationId, batchId) {
			let isSent = true;
			await changeAndRun((rows) => {
				const batch = rows.find((row) => row.operationId === batchId);
				isSent = batch === undefined || batch.isSent;
				if (batch !== undefined && !isSent) {
					return { remove: [batch] };
				}
				const action = { kind: "undo-group", batchId } as const;
				return {
					put: [rowOf(rows, review, operationId, action)],
					remove: rows.filter((row) => row.failure !== undefined && isUndoOf(row, batchId)),
				};
			});
			return isSent;
		},
		retry: (operationId) =>
			changeAndRun((rows) => {
				const { snapshotId, policy } = current;
				const row = rows.find((held) => held.operationId === operationId);
				// One on another revision keeps that, so it fails again.
				return row === undefined
					? {}
					: { put: [{ ...row, snapshotId, policy, failure: undefined }] };
			}),
		discard: (operationId) =>
			changeAndRun((rows) => {
				const row = rows.find((held) => held.operationId === operationId);
				if (row === undefined) {
					return {};
				}
				const { action } = row;
				return {
					remove:
						action.kind === "add-comment"
							? rows.filter((held) => isOnComment(held, action.commentId))
							: [row],
				};
			}),
		noticed() {
			later(FIRST_WAIT_MS);
		},
		wake() {
			isChecked = false;
			wait = FIRST_WAIT_MS;
			void run();
		},
		stop() {
			isStopped = true;
			clearTimeout(timer);
			timer = undefined;
		},
	};
}
