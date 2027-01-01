import { ReviewApiError, reviewClient } from "@mergemap/api/client";
import type { Fetch } from "@mergemap/api/client";
import type { Anchor, ReviewAction, ReviewEventRequest, ReviewMark } from "@mergemap/contracts";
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
import { browserLock } from "./browser-store";
import { localRoutes } from "./local-routes";
import type { KeptDraft, Launch } from "./local-routes";
import { localSync } from "./local-sync";
import type { Watched } from "./local-sync";
import {
	anchorIn,
	spotKey,
	spotOf,
	withComment,
	withDraft,
	withoutComment,
	withResolved,
} from "./notes";
import { isReadOnly, openedIn } from "./opened";
import { NotFoundError, NotSavedError } from "./provider";
import type { Milestone, Notes, Place, Review, ReviewProvider, SavedWork } from "./provider";

/** The page says beside it where the review is now. */
const movedText = "This wasn't saved, since the review has moved on.";
const noSession = "This page has no session. Run mergemap again and open its link.";

/** The server gave no answer, or none that ends. */
class StoppedError extends Error {
	override readonly name = "StoppedError";
}

/** What the page says about an action that wasn't saved, or nothing for a fault of the page's own. */
function unsavedText(error: unknown): string | undefined {
	if (error instanceof StoppedError) {
		return "Mergemap has stopped, so this wasn't saved. Run mergemap again.";
	}
	if (isRefusedAs(error, "conflict")) {
		return movedText;
	}
	if (isRefusedAs(error, "unauthenticated")) {
		return noSession;
	}
	return error instanceof ReviewApiError || error instanceof NotFoundError
		? `This wasn't saved. ${error.message}`
		: undefined;
}

/**
 * What can fail apart from the rest: the session, what the reviewer did, and the draft of a place.
 * Saving one says nothing of another, whose text may still be unsaved.
 */
type Subject = "session" | "event" | `draft ${string}`;

const draftAt = (place: Place): Subject => `draft ${spotKey(spotOf(place))}`;

/** What a draft on an earlier comparison goes by on the page. */
const oldDraftId = (anchor: Anchor): string =>
	JSON.stringify([anchor.comparisonId, spotKey(spotOf(anchor))]);

/** The marks with those that an action wrote, in place of the ones the files had. */
function withWritten(marks: Array<ReviewMark>, written: Array<ReviewMark>): Array<ReviewMark> {
	const files = new Set(written.map(({ fileId }) => fileId));
	return [...marks.filter(({ fileId }) => !files.has(fileId)), ...written];
}

/**
 * Serves the review a run of the `mergemap` command opened, and saves the reviewer's work through
 * it. Nothing is saved on an earlier comparison.
 *
 * @param page Whether someone looks at the page, for how often it asks what's synced.
 */
export function liveReviews(
	fetch: Fetch,
	page: Watched = { isVisible: () => true, onWake() {} },
): ReviewProvider {
	const client = reviewClient(fetch);
	const local = localRoutes(fetch);
	/** Why each thing that isn't saved wasn't, with the last failure last. */
	const failures = shallowRef<ReadonlyMap<Subject, string>>(new Map());
	const problem = computed(() => [...failures.value.values()].at(-1));
	const launched = shallowRef<Launch>();
	const start = ref<{ reviewId: string; label: string }>();
	/** The work on each snapshot that was opened, as the server last said it is. */
	const held = new Map<string, SavedWork>();
	/** The review that shows, which is the one to read again. */
	const showing = shallowRef<Review>();
	/** The unsent comments on the comparisons before the latest. */
	const oldDrafts = shallowRef<Array<KeptDraft>>([]);
	/** What the run says of the snapshot it opened, while that one shows. */
	const said = computed(() =>
		launched.value?.snapshotId === showing.value?.manifest.snapshotId ? launched.value : undefined,
	);
	/** The last request about each thing, until it's answered with a success. */
	const unanswered = new Map<string, ReviewEventRequest>();
	/** One write after another, so a draft typed first never lands last. */
	const inTurn = browserLock(undefined);

	/** Forgets the failures of these, which are saved now. */
	const settle = (...saved: Array<Subject>): void => {
		failures.value = new Map([...failures.value].filter(([subject]) => !saved.includes(subject)));
	};
	/** What a review that moved on refused, which says nothing of the one that's opened next. */
	const movedOn = (): Array<Subject> =>
		[...failures.value].flatMap(([subject, text]) => (text === movedText ? [subject] : []));
	const fail = (subject: Subject, text: string): void => {
		settle(subject);
		failures.value = new Map([...failures.value, [subject, text]]);
	};

	/** Waits for the server, and says so on the page when the session is gone. */
	async function answerTo<T>(asked: Promise<T>): Promise<T> {
		try {
			return await asked;
		} catch (error) {
			if (isRefusedAs(error, "unauthenticated")) {
				fail("session", noSession);
				// The server's own words are for an app that has a way to sign in.
				throw new ReviewApiError(error.status, { ...error.error, message: noSession });
			}
			throw error instanceof ReviewApiError
				? error
				: new StoppedError("Mergemap has stopped. Run mergemap again.", { cause: error });
		}
	}

	/**
	 * Reads the work on the open review again, in turn with what this page writes. The drafts stay as
	 * they are, since the service has none. An answer on another comparison than the open one, like the
	 * latest for an earlier one, changes nothing.
	 */
	async function readAgain(): Promise<void> {
		const review = showing.value;
		if (review === undefined) {
			return;
		}
		await inTurn(review.id, async () => {
			const answer = await answerTo(client.review(review.id));
			const { snapshotId } = review.manifest;
			if (answer.manifest.snapshotId === snapshotId) {
				held.set(snapshotId, workIn(answer, workOn(review).notes.drafts));
			}
		});
	}

	const syncing = localSync(
		{
			sync: () => answerTo(local.sync()),
			syncNow: () => answerTo(local.syncNow()),
			events: (reviewId, after) => answerTo(client.events(reviewId, after)),
			readAgain,
		},
		page,
	);

	const workOn = ({ manifest }: Review): SavedWork => {
		const work = held.get(manifest.snapshotId);
		if (work === undefined) {
			throw new Error(`The snapshot ${manifest.snapshotId} was never opened.`);
		}
		return work;
	};

	/**
	 * Runs one write, and keeps what it changed once all of it is saved.
	 *
	 * @param subjects What it saves. A failure is the first one's, and stands until that is saved.
	 */
	const save = <Part extends Partial<SavedWork>>(
		review: Review,
		subjects: [Subject, ...Array<Subject>],
		write: () => Promise<(work: SavedWork) => Part>,
	): Promise<Part> =>
		inTurn(review.id, async () => {
			try {
				const change = await write();
				const work = workOn(review);
				const part = change(work);
				held.set(review.manifest.snapshotId, { ...work, ...part });
				settle("session", ...subjects);
				return part;
			} catch (error) {
				if (isRefusedAs(error, "conflict")) {
					syncing.refused();
				}
				const text = unsavedText(error);
				if (text === undefined) {
					throw error;
				}
				fail(subjects[0], text);
				throw new NotSavedError(text, { cause: error });
			}
		});

	/**
	 * Sends what the reviewer did. After a write that failed, the same action on the same thing
	 * sends the same request, since the server may have applied it and only its answer was lost.
	 *
	 * @param about What the action is on. Another action on it takes the place of the lost one.
	 * @param actionOf Makes the action. It gets the operation's ID, for a comment to go by.
	 * @param then What else has to be saved before the action counts as done.
	 */
	async function send(
		{ id, manifest: { snapshotId } }: Review,
		about: string,
		actionOf: (operationId: string) => ReviewAction,
		then: () => Promise<void> = async () => {},
	) {
		const key = `${snapshotId} ${about}`;
		const requestAs = (operationId: string): ReviewEventRequest => ({
			operationId,
			snapshotId,
			action: actionOf(operationId),
		});
		const lost = unanswered.get(key);
		const isRetry =
			lost !== undefined && JSON.stringify(requestAs(lost.operationId)) === JSON.stringify(lost);
		const request = isRetry ? lost : requestAs(crypto.randomUUID());
		unanswered.set(key, request);
		const answer = await answerTo(client.send(id, request));
		syncing.saved(answer.event);
		await then();
		unanswered.delete(key);
		return answer;
	}

	async function changeMark(review: Review, action: ReviewAction & { fileId: string }) {
		const { marks } = await save(review, ["event"], async () => {
			const answer = await send(review, `file ${action.fileId}`, () => action);
			return (work) => ({ marks: withWritten(work.marks, answer.marks) });
		});
		return marks;
	}
	/**
	 * Marks a group or takes its marks off, and gives the event with the marks it wrote. Nothing when
	 * the review has moved on since the group was shown, which whoever shows it says.
	 */
	async function changeGroup(
		review: Review,
		about: string,
		action: Extract<ReviewAction, { kind: "mark-group" | "undo-group" }>,
	) {
		let answer: Awaited<ReturnType<typeof send>> | undefined;
		const { marks } = await save(review, ["event"], async () => {
			try {
				answer = await send(review, about, () => action);
			} catch (error) {
				if (!isRefusedAs(error, "conflict")) {
					throw error;
				}
				syncing.refused();
			}
			return (work) => ({ marks: withWritten(work.marks, answer?.marks ?? []) });
		});
		return { answer, marks };
	}
	async function changeNotes(
		review: Review,
		subjects: [Subject, ...Array<Subject>],
		write: () => Promise<(notes: Notes) => Notes>,
	): Promise<Notes> {
		const { notes } = await save(review, subjects, async () => {
			const change = await write();
			return (work) => ({ notes: change(work.notes) });
		});
		return notes;
	}

	answerTo(local.launch()).then(
		(launch) => {
			launched.value = launch;
			start.value = { reviewId: launch.reviewId, label: "the one this run of mergemap opened" };
		},
		(error) => {
			// oxlint-disable-next-line no-console -- opening the review says what's wrong, and this is only its notices.
			console.error("What this run of mergemap opened couldn't be read.", error);
		},
	);

	const shown = new Set<Milestone>();
	/** How many times a review was asked for, which tells the latest call from an earlier one. */
	let asked = 0;

	return {
		problem,
		notices: computed(() => said.value?.notices ?? []),
		citationProblems: computed(() => said.value?.citationProblems ?? []),
		start,
		savedWhere: "on this machine",
		marksGroups: ref(true),
		resolvesFindings: true,
		sync: {
			...syncing.sync,
			oldDrafts: computed(() =>
				oldDrafts.value.map(({ anchor, path, body }) => ({
					id: oldDraftId(anchor),
					spot: spotOf(anchor),
					path,
					body,
				})),
			),
			async discard(id) {
				const draft = oldDrafts.value.find(({ anchor }) => oldDraftId(anchor) === id);
				const review = showing.value;
				if (draft === undefined || review === undefined) {
					return;
				}
				const { anchor } = draft;
				try {
					await answerTo(local.keepDraft(review.id, { anchor, body: "" }));
				} catch (error) {
					const text = unsavedText(error);
					if (text === undefined) {
						throw error;
					}
					fail(`draft ${id}`, text);
					return;
				}
				settle(`draft ${id}`);
				oldDrafts.value = oldDrafts.value.filter((kept) => kept !== draft);
			},
		},
		async open(reviewId, comparisonId, since) {
			asked += 1;
			const call = asked;
			try {
				const answer = await askedReview((at) => answerTo(client.review(reviewId, at)), {
					comparisonId,
					since,
				});
				const kept = await answerTo(local.drafts(reviewId));
				// Only the latest comparison has a place for a draft. The review can have moved on between
				// the two answers, and the drafts of the one that's open then are still its own.
				const latestId =
					answer.history?.comparisons.at(-1)?.comparisonId ?? openedIn(answer).comparisonId;
				const isOfLatest = ({ anchor }: KeptDraft) => anchor.comparisonId === latestId;
				const drafts = isReadOnly(answer) ? [] : kept.filter(isOfLatest);
				held.set(answer.manifest.snapshotId, workIn(answer, drafts));
				const review = reviewIn(answer);
				if (call === asked) {
					showing.value = review;
					oldDrafts.value = kept.filter((draft) => !isOfLatest(draft));
					settle(...movedOn());
					syncing.opened(answer);
				}
				return review;
			} catch (error) {
				throw isRefusedAs(error, "not_found")
					? new NotFoundError(`There is no review “${reviewId}”.`)
					: error;
			}
		},
		earlier: ({ id }) => askedEarlier(answerTo(client.earlier(id))),
		...snapshotReads(client, answerTo),
		reached(milestone) {
			if (shown.has(milestone)) {
				return;
			}
			shown.add(milestone);
			answerTo(local.reached(milestone)).catch((error) => {
				// oxlint-disable-next-line no-console -- it only times the page, and the reviewer loses nothing.
				console.error(`The time of the first ${milestone} couldn't be reported.`, error);
			});
		},
		work: {
			async read(review, comparisonId = review.scope.comparisonId) {
				if (comparisonId !== review.scope.comparisonId) {
					throw new NotFoundError(missing("comparison", comparisonId));
				}
				return workOn(review);
			},
			mark: (review, fileId, contextDigest) =>
				changeMark(review, { kind: "mark-file", fileId, contextDigest }),
			unmark: (review, fileId) => changeMark(review, { kind: "unmark-file", fileId }),
			keepDraft: (review, place, body) =>
				changeNotes(review, [draftAt(place)], async () => {
					const draft = { anchor: await anchorIn(place), body: body.trim() === "" ? "" : body };
					await answerTo(local.keepDraft(review.id, draft));
					return (notes) => withDraft(notes, draft.anchor, draft.body);
				}),
			addComment: (review, place, body) =>
				changeNotes(review, ["event", draftAt(place)], async () => {
					const anchor = await anchorIn(place);
					const { fileId, target } = anchor;
					const { event } = await send(
						review,
						`comment at ${JSON.stringify([fileId, target])}`,
						(operationId) => ({ kind: "add-comment", commentId: operationId, anchor, body }),
						() => answerTo(local.keepDraft(review.id, { anchor, body: "" })),
					);
					const comment = { id: event.operationId, anchor, body, at: event.at };
					return (notes) => withComment(notes, comment);
				}),
			removeComment: (review, commentId) =>
				changeNotes(review, ["event"], async () => {
					await send(review, `comment ${commentId}`, () => ({ kind: "remove-comment", commentId }));
					return (notes) => withoutComment(notes, commentId);
				}),
			restoreComment: (review, comment) =>
				changeNotes(review, ["event"], async () => {
					const { id: commentId } = comment;
					await send(review, `comment ${commentId}`, () => ({
						kind: "restore-comment",
						commentId,
					}));
					return (notes) => ({ ...notes, comments: [...notes.comments, comment] });
				}),
			decide: (review, kind, body) =>
				changeNotes(review, ["event"], async () => {
					const { event } = await send(review, "decision", () => ({
						kind: "decide",
						decision: kind,
						body,
					}));
					const { id: comparisonId, head } = review.manifest.comparison;
					const decision = { kind, body, comparisonId, head, at: event.at };
					return (notes) => ({ ...notes, decision });
				}),
			async markGroup(review, { id: patternId, manifestDigest }) {
				const { answer, marks } = await changeGroup(review, `group ${patternId}`, {
					kind: "mark-group",
					patternId,
					manifestDigest,
				});
				return {
					result:
						answer === undefined
							? { ok: false, reason: "stale-preview", fileIds: [] }
							: {
									ok: true,
									inserted: answer.marks,
									// The batch of a group's marks goes by the operation that made them.
									batchId: answer.event.operationId,
									isSending: false,
								},
					marks,
				};
			},
			async undoGroup(review, batchId) {
				const { answer, marks } = await changeGroup(review, `batch ${batchId}`, {
					kind: "undo-group",
					batchId,
				});
				return {
					result:
						answer === undefined
							? { ok: false }
							: { ok: true, removed: answer.marks.length, isSending: false },
					marks,
				};
			},
			setResolved: (review, evidenceId, isResolved) =>
				changeNotes(review, ["event"], async () => {
					await send(review, `finding ${evidenceId}`, () => ({
						kind: isResolved ? "resolve-finding" : "reopen-finding",
						evidenceId,
					}));
					return (notes) => withResolved(notes, { evidenceId }, isResolved);
				}),
		},
	};
}
