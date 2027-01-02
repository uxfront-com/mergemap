import type { AskedComparison, ReviewAnswer, ReviewBinding } from "@mergemap/api";
import { ReviewApiError, requestsTo, reviewClient } from "@mergemap/api/client";
import type { Fetch } from "@mergemap/api/client";
import type { Anchor } from "@mergemap/contracts";
import {
	applyBatch,
	blobsOf,
	isActive,
	markFile,
	memoryMarkStore,
	undoBatch,
	unmarkFile,
} from "@mergemap/review";
import { computed, ref, shallowRef } from "vue";

import { missing } from "./address";
import {
	askedEarlier,
	askedReview,
	isRefusedAs,
	reviewIn,
	snapshotReads,
	workIn,
} from "./answered";
import type { Lock } from "./browser-store";
import { isOnComment, reviewQueue } from "./hosted-queue";
import type { ReviewQueue } from "./hosted-queue";
import { hostedStore } from "./hosted-store";
import type { ActionRow, DraftRow, Failure, Owner } from "./hosted-store";
import { anchorIn, spotKey, spotOf, withResolved } from "./notes";
import { isReadOnly } from "./opened";
import {
	NotFoundError,
	NotSavedError,
	OtherRevisionError,
	RestrictedError,
	SignInNeededError,
} from "./provider";
import type {
	Account,
	Notes,
	OldDraft,
	Place,
	Review,
	ReviewProvider,
	SavedWork,
	SignIn,
	Spot,
	SyncItem,
} from "./provider";
import { withTimeLimit } from "./time-limit";
import { waitText } from "./words";

const HTTP_UNAUTHORIZED = 401;
const HTTP_TOO_MANY = 429;

/** What one tab tells the others. */
export type Message =
	| { kind: "changed"; accountId: string; reviewId: string }
	| { kind: "settled"; accountId: string; reviewId: string; row: ActionRow }
	| { kind: "lost"; accountId: string; reviewId: string }
	| { kind: "signed-out"; accountId: string };

/** What the provider takes from the browser. */
export interface Surroundings {
	fetch: Fetch;
	/** Gives the browser's IndexedDB. It may throw, as a browser does that blocks it. */
	database: () => IDBFactory;
	/** Shared by the browser's tabs, where it can. */
	lock: Lock;
	signIn: SignIn;
	/** Tells the other tabs, and hears them. */
	channel: { post(message: Message): void; listen(hear: (message: Message) => void): void };
	/** Calls back when the connection or the page is back. */
	onWake(wake: () => void): void;
}

const signInText = "Your session has ended. Sign in again to go on.";
const unreachable = "Mergemap can't be reached. Check your connection, then try again.";
const outdatedService =
	"This service can't tell which workspace the review is in, so it has to be updated first.";
const lostText = (reviewId: string): string => `There is no review “${reviewId}”.`;
const signedOutText = "You signed out, so this review is closed.";
const unreadableText =
	"Some unsent work in this browser can't be read, so it isn't shown and isn't sent.";
const noStorageText =
	"This browser can't keep your unsent work. It's sent as usual, and what isn't sent yet ends with this page.";

/** What a failure to read means, for the page. */
function readingError(error: unknown): Error {
	if (!(error instanceof ReviewApiError)) {
		return new Error(unreachable, { cause: error });
	}
	if (error.status === HTTP_UNAUTHORIZED) {
		return new SignInNeededError(signInText, { cause: error });
	}
	if (error.status === HTTP_TOO_MANY) {
		return new Error(`Mergemap got too many requests. ${waitText(error.retryAfter)}`, {
			cause: error,
		});
	}
	const record = error.error;
	return record.code === "unavailable" && record.reason === "restricted"
		? new RestrictedError(record.message, { cause: error })
		: error;
}

/** Why an action waits for the reviewer. */
const failureTexts: Record<Failure["kind"], string> = {
	"other-revision":
		"The review moved to another revision before this was sent, and it's never moved to code you didn't see.",
	"newer-report": "This revision got a newer report before this was sent.",
	"stricter-policy": "The workspace's data policy got stricter before this was sent.",
	"group-changed": "The group changed before this was sent.",
	refused: "Mergemap refused this.",
};
const groupChangedText =
	"This group changed before Mergemap had your marks, so none of its files were marked.";

/** Whether a row marked a group that isn't there any more as it was shown. */
const isOnChangedGroup = ({ action, failure }: ActionRow): boolean =>
	action.kind === "mark-group" &&
	failure !== undefined &&
	["other-revision", "newer-report", "group-changed"].includes(failure.kind);

/** What the page says of a row that failed, and whether it can be sent again. */
function failedItem(row: ActionRow): Pick<SyncItem, "reason" | "isGroupChanged" | "canRetry"> {
	if (row.failure === undefined) {
		return { canRetry: false };
	}
	if (isOnChangedGroup(row)) {
		return { reason: groupChangedText, isGroupChanged: true, canRetry: false };
	}
	const { kind, message } = row.failure;
	const reason = [failureTexts[kind], message].filter(Boolean).join(" ");
	return { reason, canRetry: kind !== "other-revision" };
}

type Comment = Notes["comments"][number];

/** A review that this page has read, at the latest comparison it knows, where its work goes. */
interface Opened {
	owner: Owner;
	review: Review;
	/** The viewer's work that the service has, on that comparison. */
	held: SavedWork;
	/** Every comment this page has seen, for one that's put back. */
	known: Map<string, Comment>;
	/** The comments the service has, or had until they were removed. */
	arrived: Set<string>;
	/** Where to read the events on from, which is the smallest thing to ask about access. */
	cursor: number;
	/** Whether the review has gone on to another snapshot. */
	isBehind: boolean;
	queue: ReviewQueue;
}

/** The work with one more action on it, as the service will have it. */
async function withAction(
	{ marks, notes }: SavedWork,
	{ operationId, action, at }: ActionRow,
	{ review: { manifest, patterns, scope }, known }: Pick<Opened, "review" | "known">,
): Promise<SavedWork> {
	const { reviewId, reviewerId, comparisonId } = scope;
	const withOne = (comment: Comment | undefined): SavedWork =>
		comment === undefined || notes.comments.some(({ id }) => id === comment.id)
			? { marks, notes }
			: { marks, notes: { ...notes, comments: [...notes.comments, comment] } };
	const by = { reviewId, reviewerId, actorId: reviewerId, operationId, at };
	switch (action.kind) {
		case "mark-file": {
			const { fileId, contextDigest } = action;
			const file = manifest.files.find((changed) => changed.fileId === fileId);
			const store = memoryMarkStore(marks);
			if (file !== undefined) {
				await markFile({ ...by, contextDigest }, file, comparisonId, store);
			}
			return { marks: store.marks(scope), notes };
		}
		case "unmark-file": {
			const store = memoryMarkStore(marks);
			await unmarkFile({ ...by, comparisonId, fileId: action.fileId }, store);
			return { marks: store.marks(scope), notes };
		}
		case "mark-group": {
			const { patternId, manifestDigest } = action;
			const pattern = patterns.find(({ id }) => id === patternId);
			const store = memoryMarkStore(marks);
			if (pattern !== undefined) {
				const batch = { ...by, batchId: operationId, manifestDigest };
				await applyBatch(batch, { pattern, files: manifest.files }, store);
			}
			return { marks: store.marks(scope), notes };
		}
		case "undo-group": {
			const store = memoryMarkStore(marks);
			await undoBatch({ ...by, comparisonId, batchId: action.batchId }, store);
			return { marks: store.marks(scope), notes };
		}
		case "add-comment": {
			const comment = { id: action.commentId, anchor: action.anchor, body: action.body, at };
			known.set(comment.id, comment);
			return withOne(comment);
		}
		case "restore-comment":
			return withOne(known.get(action.commentId));
		case "remove-comment": {
			const comments = notes.comments.filter(({ id }) => id !== action.commentId);
			return { marks, notes: { ...notes, comments } };
		}
		case "decide": {
			const { head } = manifest.comparison;
			const decision = { kind: action.decision, body: action.body, comparisonId, head, at };
			return { marks, notes: { ...notes, decision } };
		}
		case "resolve-finding":
		case "reopen-finding": {
			const { kind, evidenceId } = action;
			const isResolved = kind === "resolve-finding";
			return { marks, notes: withResolved(notes, { evidenceId, at }, isResolved) };
		}
	}
}

/** What a draft goes by on the page. */
const draftId = (draft: DraftRow): string => JSON.stringify([draft.comparisonId, spotKey(draft)]);

/** Where an action on a review is made. */
const atOf = ({ manifest }: Review) => ({
	snapshotId: manifest.snapshotId,
	comparisonId: manifest.comparison.id,
});

/** In an anchor made here, which has no text to make a digest of. */
const NO_DIGEST = "";
const isSendable = ({ target }: Anchor): boolean =>
	target.kind === "file" || target.contextDigest !== NO_DIGEST;

/** Where a draft is. A line's only says where, and its comment gets the anchor the service makes. */
function placeOf({ manifest }: Review, { fileId, line }: Spot): Anchor {
	const side = line?.side ?? "new";
	const blobs = blobsOf(manifest, fileId);
	return {
		comparisonId: manifest.comparison.id,
		fileId,
		blob: (line === undefined ? (blobs?.new ?? blobs?.old) : blobs?.[side]) ?? "",
		state: "current",
		target:
			line === undefined
				? { kind: "file" }
				: {
						kind: "lines",
						side,
						startLine: line.number,
						endLine: line.number,
						contextDigest: NO_DIGEST,
					},
	};
}

/**
 * Serves the reviews of the hosted service, and sends the reviewer's work to it. An action shows at
 * once, and is kept in this browser until the service acknowledges it. The report, the patches and
 * the source are only ever in the page's memory.
 */
export function hostedReviews({
	fetch,
	database,
	lock,
	signIn,
	channel,
	onWake,
}: Surroundings): ReviewProvider {
	const within = withTimeLimit(fetch);
	const client = reviewClient(within);
	const service = requestsTo(within, "/api");
	const store = hostedStore(database);

	const viewer = shallowRef<{ id: string; name: string } | null>();
	/** The reviews this page has read. Each one's queue goes on while another is open. */
	const reviews = new Map<string, Opened>();
	const openId = shallowRef<string>();
	/** Whether the page shows a read-only comparison, and not the one the review's work goes to. */
	let isShownApart = false;
	/** The viewer's work on each read-only comparison that was opened, which nothing here changes. */
	const apart = new WeakMap<Review, SavedWork>();
	/** How many times a review was asked for, which tells the latest call from an earlier one. */
	let asked = 0;
	const items = shallowRef<Array<SyncItem>>([]);
	const oldDrafts = shallowRef<Array<OldDraft>>([]);
	const signInNeeded = ref(false);
	const marksGroups = ref(false);
	const lost = shallowRef<{ reviewId: string; message: string }>();
	/** Why the last action wasn't even kept. */
	const unsaved = ref<string>();
	const isBehind = ref(false);

	/** Asks who is signed in. Nothing when nobody is, or when it can't be told. */
	async function askViewer(): Promise<{ id: string; name: string } | undefined> {
		try {
			const answer: { user?: { id?: unknown; name?: unknown }; marksGroups?: unknown } = await (
				await service(["v1", "me"])
			).json();
			const { user } = answer;
			if (typeof user?.id !== "string") {
				return undefined;
			}
			viewer.value = { id: user.id, name: typeof user.name === "string" ? user.name : "" };
			// An older service doesn't say, and can't take them.
			marksGroups.value = answer.marksGroups === true;
			return viewer.value;
		} catch (error) {
			// Not swallowed: whatever the page asks for next says what's wrong.
			if (error instanceof ReviewApiError && error.status === HTTP_UNAUTHORIZED) {
				viewer.value = null;
			}
			return undefined;
		}
	}
	void askViewer();

	/** Closes a review for good, with everything the page's memory has of it. */
	function close(reviewId: string, message: string): void {
		reviews.get(reviewId)?.queue.stop();
		reviews.delete(reviewId);
		if (openId.value === reviewId) {
			openId.value = undefined;
			items.value = [];
			oldDrafts.value = [];
			isBehind.value = false;
			lost.value = { reviewId, message };
		}
	}

	/**
	 * Takes in that the service has no such review for whoever is signed in now. Their rows on it go,
	 * and nobody else's: another account may still have the review.
	 */
	async function lose(reviewId: string): Promise<void> {
		const opened = reviews.get(reviewId);
		const now = await askViewer();
		if (now !== undefined && opened !== undefined && now.id !== opened.owner.accountId) {
			signInNeeded.value = true;
			return;
		}
		close(reviewId, lostText(reviewId));
		if (now !== undefined) {
			channel.post({ kind: "lost", accountId: now.id, reviewId });
			// A browser that refuses this keeps rows that the next visit deletes.
			await store.forget(now.id, reviewId).catch(() => {});
		}
	}

	/** Shows where each action of the open review stands. */
	async function refresh(reviewId: string): Promise<void> {
		const opened = reviews.get(reviewId);
		if (opened === undefined || openId.value !== reviewId) {
			return;
		}
		const { owner, review } = opened;
		const { comparisonId } = review.scope;
		const [rows, drafts] = await Promise.all([store.actions(owner), store.drafts(owner)]);
		if (reviews.get(reviewId) !== opened || openId.value !== reviewId) {
			return;
		}
		items.value = rows.map((row) => ({
			id: row.operationId,
			about: { kind: "action", action: row.action },
			state: row.failure === undefined ? "pending" : "failed",
			...failedItem(row),
			isElsewhere: isShownApart || row.comparisonId !== comparisonId,
			canDiscard: row.failure !== undefined,
		}));
		oldDrafts.value = drafts
			.filter((draft) => isShownApart || draft.comparisonId !== comparisonId)
			.map((draft) => ({ id: draftId(draft), spot: draft, body: draft.body }));
	}

	/** What was acknowledged while a review is read, since the answer may be from before it. */
	const reading = new Set<{ reviewId: string; rows: Array<ActionRow> }>();

	/** Adds an acknowledged action to what the service has. */
	async function acknowledge(reviewId: string, row: ActionRow): Promise<void> {
		for (const read of reading) {
			if (read.reviewId === reviewId) {
				read.rows.push(row);
			}
		}
		const opened = reviews.get(reviewId);
		if (
			opened?.owner.accountId === row.accountId &&
			row.comparisonId === opened.review.scope.comparisonId
		) {
			if (row.action.kind === "add-comment") {
				opened.arrived.add(row.action.commentId);
			}
			opened.held = await withAction(opened.held, row, opened);
		}
	}

	/** Takes an answer in as what the service has, unless it's of another comparison. */
	function take(opened: Opened, answer: ReviewAnswer): void {
		const { manifest } = opened.review;
		opened.cursor = answer.cursor;
		if (answer.manifest.comparison.id === manifest.comparison.id) {
			opened.held = workIn(answer, []);
			for (const comment of opened.held.notes.comments) {
				opened.known.set(comment.id, comment);
				opened.arrived.add(comment.id);
			}
		}
		opened.isBehind = answer.manifest.snapshotId !== manifest.snapshotId;
		if (openId.value === answer.id) {
			isBehind.value = opened.isBehind;
		}
	}

	function openedFrom(answer: ReviewAnswer, owner: Owner): Opened {
		const { reviewId, accountId } = owner;
		const queue = reviewQueue({
			client,
			store,
			lock,
			owner,
			answer,
			events: {
				changed() {
					channel.post({ kind: "changed", accountId, reviewId });
					void refresh(reviewId);
				},
				async settled(row) {
					await acknowledge(reviewId, row);
					channel.post({ kind: "settled", accountId, reviewId, row });
				},
				answered(again) {
					take(opened, again);
					void refresh(reviewId);
				},
				signIn: (isNeeded) => (signInNeeded.value = isNeeded),
				gone: () => lose(reviewId),
			},
		});
		const opened: Opened = {
			owner,
			review: reviewIn(answer),
			held: workIn(answer, []),
			known: new Map(),
			arrived: new Set(),
			cursor: answer.cursor,
			isBehind: false,
			queue,
		};
		return opened;
	}

	const openedOf = ({ id }: Review): Opened => {
		const opened = reviews.get(id);
		if (opened === undefined) {
			throw new NotSavedError(lostText(id));
		}
		return opened;
	};

	/** The viewer's work: what the service has, and what's on its way there. */
	async function workOn(review: Review): Promise<SavedWork> {
		const settled = apart.get(review);
		if (settled !== undefined) {
			return settled;
		}
		const opened = openedOf(review);
		const { comparisonId } = review.scope;
		const [rows, drafts] = await Promise.all([
			store.actions(opened.owner),
			store.drafts({ ...opened.owner, comparisonId }),
		]);
		let work = opened.held;
		for (const row of rows) {
			// What failed didn't happen, except that a comment keeps its text and its place.
			const shows = row.failure === undefined || row.action.kind === "add-comment";
			if (shows && row.comparisonId === comparisonId) {
				work = await withAction(work, row, opened);
			}
		}
		return {
			marks: work.marks,
			notes: {
				...work.notes,
				drafts: drafts.map((draft) => ({ anchor: placeOf(review, draft), body: draft.body })),
			},
		};
	}

	/** Runs an action, and says on the page why one couldn't be kept. */
	async function kept(review: Review, action: () => Promise<void>): Promise<SavedWork> {
		try {
			await action();
			unsaved.value = undefined;
			return await workOn(review);
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			unsaved.value = `This wasn't saved. ${text}`;
			throw new NotSavedError(unsaved.value, { cause: error });
		}
	}
	const add = (
		review: Review,
		action: Parameters<ReviewQueue["add"]>[2],
		operationId: string = crypto.randomUUID(),
	) => openedOf(review).queue.add(atOf(review), operationId, action);
	/** The same ID for the comment and its operation makes one sent twice count once. */
	const addComment = (review: Review, commentId: string, anchor: Anchor, body: string) =>
		add(review, { kind: "add-comment", commentId, anchor, body }, commentId);
	const keepDraft = (review: Review, place: Place, body: string) =>
		store.keepDraft({
			...openedOf(review).owner,
			comparisonId: review.scope.comparisonId,
			...spotOf(place),
			body,
		});
	const marksAfter = async (review: Review, action: () => Promise<void>) =>
		(await kept(review, action)).marks;
	const notesAfter = async (review: Review, action: () => Promise<void>) =>
		(await kept(review, action)).notes;

	/**
	 * Marks a group or takes its marks off, and gives the files of a batch that changed. Where it
	 * stands is known by then, so the page never says that it's done while it waits.
	 */
	async function changeBatch(review: Review, batchId: string, action: () => Promise<void>) {
		const activeIn = ({ marks }: SavedWork) =>
			marks.filter((mark) => mark.batchId === batchId && isActive(mark));
		const before = activeIn(await workOn(review));
		const after = await kept(review, action);
		await refresh(review.id);
		return { before, after: activeIn(after), marks: after.marks };
	}

	/** A review as it was read, with what was acknowledged meanwhile, which it may not have. */
	interface ReadAnswer {
		answer: ReviewAnswer;
		binding: ReviewBinding;
		rows: Array<ActionRow>;
	}
	async function readAnswer(reviewId: string, at: AskedComparison = {}): Promise<ReadAnswer> {
		const read = { reviewId, rows: new Array<ActionRow>() };
		reading.add(read);
		let answer: ReviewAnswer;
		try {
			answer = await askedReview((named) => client.review(reviewId, named), at);
		} catch (error) {
			if (isRefusedAs(error, "not_found")) {
				await lose(reviewId);
				throw new NotFoundError(lostText(reviewId), { cause: error });
			}
			throw error instanceof OtherRevisionError ? error : readingError(error);
		} finally {
			reading.delete(read);
		}
		if (answer?.manifest?.comparison === undefined) {
			throw new Error("The service gave an answer this page can't read. Try again in a moment.");
		}
		const { binding } = answer;
		if (binding === undefined) {
			throw new Error(outdatedService);
		}
		return { answer, binding, rows: read.rows };
	}

	/** Makes the comparison of an answer the one that the review's work goes to. */
	async function openLatest({ answer, binding, rows }: ReadAnswer): Promise<Opened> {
		const { id: reviewId, viewerId: accountId } = answer;
		const { workspaceId, projectId } = binding;
		reviews.get(reviewId)?.queue.stop();
		const opened = openedFrom(answer, { accountId, workspaceId, projectId, reviewId });
		reviews.set(reviewId, opened);
		take(opened, answer);
		for (const row of rows) {
			await acknowledge(reviewId, row);
		}
		return opened;
	}

	/** Waits for an answer, and says what its failure means. One that finds nothing goes through. */
	async function answerTo<T>(asked: Promise<T>): Promise<T> {
		try {
			return await asked;
		} catch (error) {
			if (isRefusedAs(error, "not_found")) {
				throw error;
			}
			const said = readingError(error);
			if (said instanceof SignInNeededError) {
				signInNeeded.value = true;
			}
			throw said;
		}
	}
	const reads = snapshotReads(client, answerTo);
	/** Asks for the review's next events, and only takes in when the whole review isn't there. */
	async function confirmAccess(reviewId: string): Promise<void> {
		try {
			await client.events(reviewId, reviews.get(reviewId)?.cursor ?? 0);
		} catch (error) {
			// Not swallowed: any other failure says nothing of the access, and the read's own one shows.
			if (isRefusedAs(error, "not_found")) {
				await lose(reviewId);
			}
		}
	}
	/** Waits for a read. One that finds nothing may mean that the whole review is gone. */
	async function readOf<T>(review: Review, asked: Promise<T>): Promise<T> {
		try {
			return await asked;
		} catch (error) {
			if (error instanceof NotFoundError) {
				await confirmAccess(review.id);
			}
			throw error;
		}
	}

	channel.listen((message) => {
		const { accountId } = message;
		if (message.kind === "signed-out") {
			for (const [reviewId, { owner }] of reviews) {
				if (owner.accountId === accountId) {
					close(reviewId, signedOutText);
				}
			}
			if (viewer.value?.id === accountId) {
				viewer.value = null;
			}
			return;
		}
		const { reviewId } = message;
		if (message.kind === "settled") {
			void acknowledge(reviewId, message.row).then(() => refresh(reviewId));
			return;
		}
		const opened = reviews.get(reviewId);
		if (opened?.owner.accountId !== accountId) {
			return;
		}
		if (message.kind === "lost") {
			close(reviewId, lostText(reviewId));
		} else {
			opened.queue.noticed();
			void refresh(reviewId);
		}
	});
	onWake(() => {
		for (const { queue } of reviews.values()) {
			queue.wake();
		}
	});

	const account: Account = {
		viewer,
		signIn,
		unsent: async () => (viewer.value ? store.unsent(viewer.value.id) : []),
		async signOut() {
			const accountId = (viewer.value ?? (await askViewer()))?.id;
			try {
				await service(["auth", "sign-out"], "", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: "{}",
				});
			} catch (error) {
				throw new Error("You're still signed in, since Mergemap didn't answer. Try again.", {
					cause: error,
				});
			}
			if (accountId === undefined) {
				// Nobody was signed in, so nothing here is known to be theirs.
				return;
			}
			for (const reviewId of reviews.keys()) {
				close(reviewId, signedOutText);
			}
			viewer.value = null;
			channel.post({ kind: "signed-out", accountId });
			try {
				await store.forget(accountId);
			} catch (error) {
				throw new Error(
					"You're signed out, but this browser didn't delete your unsent work. Clear this site's data in its settings.",
					{ cause: error },
				);
			}
		},
	};

	return {
		problem: computed(() => unsaved.value ?? (store.saving.value ? undefined : noStorageText)),
		notices: computed(() => (store.hasUnreadable.value ? [unreadableText] : [])),
		// No route lists the reviews a viewer can open.
		start: ref(),
		savedWhere: "in this browser",
		marksGroups,
		resolvesFindings: true,
		// Nothing times a hosted review.
		reached: () => {},
		lost,
		account,
		sync: {
			items,
			oldDrafts,
			signInNeeded,
			isBehind,
			async retry(id) {
				await reviews.get(openId.value ?? "")?.queue.retry(id);
			},
			async discard(id) {
				const opened = reviews.get(openId.value ?? "");
				if (opened === undefined) {
					return;
				}
				const draft = (await store.drafts(opened.owner)).find((held) => draftId(held) === id);
				if (draft === undefined) {
					await opened.queue.discard(id);
				} else {
					await store.keepDraft({ ...draft, body: "" });
					await refresh(opened.owner.reviewId);
				}
			},
		},
		async open(reviewId, comparisonId, since) {
			asked += 1;
			const call = asked;
			const read = await readAnswer(reviewId, { comparisonId, since });
			const review = reviewIn(read.answer);
			const isApart = isReadOnly(review);
			if (isApart) {
				apart.set(review, workIn(read.answer, []));
			}
			const before = reviews.get(reviewId);
			const known = before?.owner.accountId === read.answer.viewerId ? before : undefined;
			// What waits to be sent is the latest comparison's, whichever one is shown.
			const latest = !isApart ? read : known === undefined ? await readAnswer(reviewId) : undefined;
			if (call !== asked) {
				// The page went on to another review meanwhile, whose states are the ones that show.
				return review;
			}
			if (viewer.value?.id !== read.answer.viewerId) {
				void askViewer();
			}
			const opened = latest && (await openLatest(latest));
			if (opened === undefined && known !== undefined) {
				const last = review.history?.comparisons.at(-1)?.comparisonId;
				known.isBehind ||= last !== known.review.manifest.comparison.id;
			}
			openId.value = reviewId;
			isShownApart = isApart;
			isBehind.value = reviews.get(reviewId)?.isBehind === true;
			signInNeeded.value = false;
			unsaved.value = undefined;
			lost.value = undefined;
			await refresh(reviewId);
			opened?.queue.start();
			return isApart || opened === undefined ? review : opened.review;
		},
		earlier: ({ id }) => askedEarlier(answerTo(client.earlier(id))),
		patch: (review, fileId, signal) => readOf(review, reads.patch(review, fileId, signal)),
		anchor: (review, fileId, line) => readOf(review, reads.anchor(review, fileId, line)),
		lines: (review, fileId, range) => readOf(review, reads.lines(review, fileId, range)),
		work: {
			async read(review, comparisonId = review.scope.comparisonId) {
				if (comparisonId !== review.scope.comparisonId) {
					throw new NotFoundError(missing("comparison", comparisonId));
				}
				return workOn(review);
			},
			mark: (review, fileId, contextDigest) =>
				marksAfter(review, () => add(review, { kind: "mark-file", fileId, contextDigest })),
			unmark: (review, fileId) =>
				marksAfter(review, () => add(review, { kind: "unmark-file", fileId })),
			keepDraft: (review, place, body) => notesAfter(review, () => keepDraft(review, place, body)),
			addComment: (review, place, body) =>
				notesAfter(review, async () => {
					const { fileId, line } = spotOf(place);
					const given = await anchorIn(place);
					const anchor = isSendable(given)
						? given
						: await readOf(review, reads.anchor(review, fileId, line));
					await addComment(review, crypto.randomUUID(), anchor, body);
					await keepDraft(review, place, "");
				}),
			removeComment: (review, commentId) =>
				notesAfter(review, () =>
					openedOf(review).queue.removeComment(atOf(review), crypto.randomUUID(), commentId),
				),
			restoreComment: (review, { id: commentId, anchor, body }) =>
				notesAfter(review, async () => {
					const { owner, arrived } = openedOf(review);
					const rows = await store.actions(owner);
					const mayHaveArrived =
						arrived.has(commentId) || rows.some((row) => isOnComment(row, commentId));
					// One that was taken back before it was sent isn't on the service to put back.
					await (mayHaveArrived
						? add(review, { kind: "restore-comment", commentId })
						: addComment(review, commentId, anchor, body));
				}),
			decide: (review, decision, body) =>
				notesAfter(review, () => add(review, { kind: "decide", decision, body })),
			async markGroup(review, { id: patternId, manifestDigest }) {
				const batchId = crypto.randomUUID();
				const action = { kind: "mark-group", patternId, manifestDigest } as const;
				const { after, marks } = await changeBatch(review, batchId, () =>
					add(review, action, batchId),
				);
				return { result: { ok: true, inserted: after, batchId, isSending: true }, marks };
			},
			async undoGroup(review, batchId) {
				let isSending = false;
				const { before, marks } = await changeBatch(review, batchId, async () => {
					const { queue } = openedOf(review);
					isSending = await queue.undoGroup(atOf(review), crypto.randomUUID(), batchId);
				});
				return { result: { ok: true, removed: before.length, isSending }, marks };
			},
			setResolved: (review, evidenceId, isResolved) =>
				notesAfter(review, () =>
					add(review, { kind: isResolved ? "resolve-finding" : "reopen-finding", evidenceId }),
				),
		},
	};
}
