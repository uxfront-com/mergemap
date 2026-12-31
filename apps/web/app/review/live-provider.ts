import { ReviewApiError, reviewClient } from "@mergemap/api/client";
import type { Fetch } from "@mergemap/api/client";
import type { ReviewAction, ReviewEventRequest } from "@mergemap/contracts";
import { blobsOf } from "@mergemap/review";
import { computed, ref, shallowRef } from "vue";

import { missing, missingAt } from "./address";
import { browserLock } from "./browser-store";
import { localRoutes } from "./local-routes";
import { anchorIn, spotKey, spotOf, withComment, withDraft, withoutComment } from "./notes";
import { NotFoundError, NotSavedError } from "./provider";
import type { Milestone, Notes, Place, Review, ReviewProvider, SavedWork } from "./provider";

const noSession = "This page has no session. Run mergemap again and open its link.";

/** The server gave no answer, or none that ends. */
class StoppedError extends Error {
	override readonly name = "StoppedError";
}

const isRefusedAs = (error: unknown, code: ReviewApiError["code"]): error is ReviewApiError =>
	error instanceof ReviewApiError && error.code === code;

/** What the page says about an action that wasn't saved, or nothing for a fault of the page's own. */
function unsavedText(error: unknown): string | undefined {
	if (error instanceof StoppedError) {
		return "Mergemap has stopped, so this wasn't saved. Run mergemap again.";
	}
	if (isRefusedAs(error, "conflict")) {
		return "This review has moved on since this page opened, so this wasn't saved. Open it from the latest mergemap run.";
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

/**
 * Serves the review a run of the `mergemap` command opened, and saves the reviewer's work through
 * it. A local review has one comparison, no pattern and no finding.
 */
export function liveReviews(fetch: Fetch): ReviewProvider {
	const client = reviewClient(fetch);
	const local = localRoutes(fetch);
	/** Why each thing that isn't saved wasn't, with the last failure last. */
	const failures = shallowRef<ReadonlyMap<Subject, string>>(new Map());
	const problem = computed(() => [...failures.value.values()].at(-1));
	const notices = ref<Array<string>>([]);
	const start = ref<{ reviewId: string; label: string }>();
	/** The work on each snapshot that was opened, as the server last said it is. */
	const held = new Map<string, SavedWork>();
	/** The last request about each thing, until it's answered with a success. */
	const unanswered = new Map<string, ReviewEventRequest>();
	/** One write after another, so a draft typed first never lands last. */
	const inTurn = browserLock(undefined);

	/** Forgets the failures of these, which are saved now. */
	const settle = (...saved: Array<Subject>): void => {
		failures.value = new Map([...failures.value].filter(([subject]) => !saved.includes(subject)));
	};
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
		await then();
		unanswered.delete(key);
		return answer;
	}

	async function changeMark(review: Review, action: ReviewAction & { fileId: string }) {
		const { marks } = await save(review, ["event"], async () => {
			const answer = await send(review, `file ${action.fileId}`, () => action);
			const written = new Map(answer.marks.map((mark) => [mark.fileId, mark]));
			return (work) => ({
				marks: [...work.marks.filter(({ fileId }) => !written.has(fileId)), ...written.values()],
			});
		});
		return marks;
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
			notices.value = launch.notices;
			start.value = { reviewId: launch.reviewId, label: "the one this run of mergemap opened" };
		},
		(error) => {
			// oxlint-disable-next-line no-console -- opening the review says what's wrong, and this is only its notices.
			console.error("What this run of mergemap opened couldn't be read.", error);
		},
	);

	const shown = new Set<Milestone>();

	return {
		problem,
		notices,
		start,
		savedWhere: "on this machine",
		async open(reviewId, comparisonId) {
			try {
				const answer = await answerTo(client.review(reviewId));
				const { manifest, viewerId } = answer;
				const { id: openId, head } = manifest.comparison;
				if (comparisonId !== undefined && comparisonId !== openId) {
					throw new NotFoundError(missing("comparison", comparisonId));
				}
				const { decision } = answer;
				held.set(manifest.snapshotId, {
					marks: answer.marks,
					notes: {
						// The reader calls every comment the reviewer's own, so it shows no one else's.
						comments: answer.comments
							.filter(({ actorId }) => actorId === viewerId)
							.map(({ id, anchor, body, at }) => ({ id, anchor, body, at })),
						drafts: await answerTo(local.drafts(reviewId)),
						...(decision && {
							decision: {
								kind: decision.kind,
								body: decision.body,
								comparisonId: openId,
								head,
								at: decision.at,
							},
						}),
					},
				});
				return {
					id: answer.id,
					title: answer.title,
					scope: { reviewId: answer.id, reviewerId: viewerId, comparisonId: openId },
					manifest,
					full: manifest,
					pullRequest: answer.pullRequest,
					checks: answer.checks,
					commits: answer.commits,
					evidence: answer.evidence,
					behaviorChanges: answer.behaviorChanges,
					patterns: answer.patterns,
					paths: answer.paths,
				};
			} catch (error) {
				throw isRefusedAs(error, "not_found")
					? new NotFoundError(`There is no review “${reviewId}”.`)
					: error;
			}
		},
		async patch({ id, manifest }, fileId) {
			try {
				return await answerTo(client.patch(id, manifest.snapshotId, fileId));
			} catch (error) {
				throw isRefusedAs(error, "not_found")
					? new NotFoundError(missing("changed file", fileId))
					: error;
			}
		},
		async anchor({ id, manifest }, fileId, line) {
			try {
				return await answerTo(client.anchor(id, manifest.snapshotId, fileId, line));
			} catch (error) {
				if (!isRefusedAs(error, "not_found")) {
					throw error;
				}
				const blobs = blobsOf(manifest, fileId);
				const hasSide = line === undefined || blobs?.[line.side] !== null;
				const part = blobs === undefined ? "file" : hasSide ? "line" : "side";
				throw new NotFoundError(missingAt(part, fileId, line));
			}
		},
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
			markGroup: async () => {
				throw new Error("A local review has no pattern, so it has no group to mark.");
			},
			undoGroup: async () => {
				throw new Error("A local review has no pattern, so it has no group to undo.");
			},
			setResolved: async () => {
				throw new Error("A local review has no finding to resolve.");
			},
		},
	};
}
