import { isDeepStrictEqual } from "node:util";

import type { Anchor, Comparison, ReviewEvent, ReviewMark } from "@mergemap/contracts";
import { inServiceOrder, isActive, replayMarks } from "@mergemap/review";
import type { KnownEvent, MarkedContent, MarkScope, MarkStore } from "@mergemap/review";

import type { Database, DatabaseFile } from "./database";
import { StoreError } from "./error";
import {
	isPending,
	marksWithin,
	pendingFileIds,
	readEvent,
	readMark,
	transactionGuard,
	writeMarks,
} from "./log";
import type { Operation } from "./log";
import { readDocument, readRecord } from "./record";

/** One review inside a transaction, as no other writer can change it meanwhile. */
export interface ReviewLog {
	/** The review's current snapshot, or nothing before the first one is set. */
	snapshotId: string | undefined;
	/** The marks, as a part of this transaction. */
	marks: MarkStore;
	/** Every reviewer's events on the review, in the service's order, as `inServiceOrder` gives it. */
	events: Array<ReviewEvent>;
	/** The event an operation made, on this review or another one, also once it was acknowledged. */
	eventOf(operation: Operation): Promise<ReviewEvent | undefined>;
	/** Adds an event after the review's last one, and to `pending`. */
	append(event: Omit<ReviewEvent, "sequence">): Promise<ReviewEvent>;
}

/** A comparison a review had, with the last snapshot of it. */
export interface SavedComparison {
	snapshotId: string;
	/** Unset for one from before a log kept its comparisons, when its snapshot may still say it. */
	comparison?: Pick<Comparison, "id"> & Partial<Pick<Comparison, "base" | "head">>;
}

/** What one read of a service gave of a review's events. */
export interface ReadEvents {
	/** The review's ID on the service, since a sequence counts only in that review. */
	serviceReviewId: string;
	/** The cursor it was read on from. A read from 0 says all over again what the service has. */
	after: number;
	/**
	 * The reviewer's own events on one comparison, and what took a mark off on any other, each with
	 * the service's sequence.
	 */
	events: Array<ReviewEvent>;
	/** Where to read on from next. */
	cursor: number;
}

/** What was done on a review so far. */
export interface DoneReview {
	/** The reviewer's marks on every comparison of the review. */
	marks: Array<ReviewMark>;
	/** Every reviewer's events on the review, in the order that counts. */
	events: Array<ReviewEvent>;
}

/** What a review leaves as it moves on to another snapshot. */
export interface LeftReview extends DoneReview {
	/** The snapshot it was at, which the cache may no longer hold. */
	snapshotId: string;
	/** The comparison of that snapshot. Unset for one from an old log that didn't say it. */
	comparisonId?: string;
}

/** What carries a reviewer's marks along as a review moves on. */
export interface MarkCarrier {
	reviewerId: string;
	/**
	 * Gives the marks to write on the latest comparison. It's called inside the transaction, so of the
	 * store it may call `snapshots` and nothing else, or it waits for itself.
	 */
	carry(left: LeftReview): Promise<Array<ReviewMark>>;
	/** Names an unmark that has to be sent, each time with another ID. */
	newOperationId(): string;
}

/**
 * Gives the marks, on any comparison, that unmarks from other comparisons take off, as they are then.
 * It's called inside the transaction, as `MarkCarrier.carry` is, whenever an event is new here, since
 * that can also be a mark that is older than an unmark the log has.
 *
 * @param added The unmarks that weren't here before, so each is newer than any mark without an event.
 */
export type TakeOff = (added: Array<ReviewEvent>, done: DoneReview) => Promise<Array<ReviewMark>>;

/** What was done on each review, and which snapshot it is at. */
export interface ReviewStore {
	/** The ID of a review's current snapshot, which the cache may no longer hold. */
	snapshotId(reviewId: string): Promise<string | undefined>;
	/**
	 * Makes a snapshot the review's current one, and its comparison the review's latest. The marks that
	 * `carrier` gives land together with the move, and none of them is added to `pending`. A review's
	 * first snapshot has nothing to carry.
	 *
	 * A mark that the move takes off gets an unmark of its own in `pending` when what marked it or what
	 * unmarked it wasn't sent yet. The service orders by what it gets last, so the older mark would
	 * count there again.
	 */
	setSnapshotId(
		reviewId: string,
		snapshotId: string,
		comparison: Pick<Comparison, "id" | "base" | "head">,
		carrier?: MarkCarrier,
	): Promise<void>;
	/** Each comparison a review had, once, from the oldest to the latest. */
	comparisons(reviewId: string): Promise<Array<SavedComparison>>;
	/** Where to read a comparison's events on from, which is 0 for another review of the service. */
	cursor(
		on: Pick<MarkScope, "reviewId" | "comparisonId">,
		serviceReviewId: string,
	): Promise<number>;
	/**
	 * Takes in what the reviewer did on the service: the events, the marks they make and the cursor
	 * land together. An event that's here already only gets its place in the service's order. None of
	 * it is added to `pending`.
	 *
	 * @param takeOff What the unmarks from other comparisons do. Without it, they only get their place.
	 * @returns The sequence here of the last event that was read, or nothing when it changed nothing
	 * of what the events add up to.
	 */
	takeIn(
		scope: MarkScope,
		read: ReadEvents,
		content: MarkedContent,
		takeOff?: TakeOff,
	): Promise<number | undefined>;
	/**
	 * Takes in the marks that the service has on a comparison and that are missing here, as they are,
	 * and adds none of them to `pending`. It leaves a file that is marked here, and one with an unsent
	 * action on any comparison.
	 *
	 * @param areRuledOn Whether this machine decided which marks carry to the comparison. Then a mark
	 * whose event is here stays out, since that decision read the whole text.
	 * @returns Whether it wrote any.
	 */
	takeMarks(scope: MarkScope, hosted: Array<ReviewMark>, areRuledOn: boolean): Promise<boolean>;
	/** Runs `work` so that its reads and writes land together or not at all. */
	transaction<T>(reviewId: string, work: (held: ReviewLog) => Promise<T>): Promise<T>;
}

/** A comment that hasn't been sent, at its place. */
export interface CommentDraft {
	anchor: Anchor;
	body: string;
}

/** The drafts of comments. They never leave the machine, so none is in `pending`. */
export interface DraftStore {
	/** The drafts on one comparison, in the order they were first kept. */
	list(scope: MarkScope): Promise<Array<CommentDraft>>;
	/** Keeps the draft of its place, over the one that was there. A blank body removes it. */
	keep(scope: MarkScope, draft: CommentDraft): Promise<void>;
	/** How many drafts there are, on every review. */
	count(): Promise<number>;
}

/** Adds an event to its review, checked. */
function insertEvent(
	database: Database,
	reviewId: string,
	{ event, serviceSequence }: KnownEvent,
): void {
	const { sequence, actorId, operationId } = event;
	const name = `The event of ${operationId}`;
	readRecord(name, () => readDocument("review-event", event));
	if (event.reviewId !== reviewId) {
		throw new StoreError("invalid-record", `${name} isn't on the review ${reviewId}.`);
	}
	database
		.prepare(
			`INSERT INTO events (review_id, sequence, service_sequence, actor_id, operation_id, record)
			VALUES (?, ?, ?, ?, ?, ?)`,
		)
		.run(reviewId, sequence, serviceSequence ?? null, actorId, operationId, JSON.stringify(event));
}

/** The sequence here of a review's last event, or 0. */
function lastSequenceIn(database: Database, reviewId: string): number {
	const row = database
		.prepare("SELECT max(sequence) AS sequence FROM events WHERE review_id = ?")
		.get(reviewId);
	return Number(row?.sequence ?? 0);
}

/** Adds an event after the review's last one, and to `pending`. */
function appendEvent(
	database: Database,
	reviewId: string,
	given: Omit<ReviewEvent, "sequence">,
): ReviewEvent {
	const event: ReviewEvent = { ...given, sequence: lastSequenceIn(database, reviewId) + 1 };
	const { actorId, operationId } = event;
	insertEvent(database, reviewId, { event });
	// An event that wrote marks is there already, from the marks.
	database
		.prepare(
			`INSERT INTO operations (actor_id, operation_id, marks) VALUES (?, ?, '[]')
			ON CONFLICT DO NOTHING`,
		)
		.run(actorId, operationId);
	return event;
}

function cursorIn(
	database: Database,
	{ reviewId, comparisonId }: Pick<MarkScope, "reviewId" | "comparisonId">,
	serviceReviewId: string,
): number {
	const row = database
		.prepare(
			`SELECT cursor FROM cursors
			WHERE review_id = ? AND comparison_id = ? AND service_review_id = ?`,
		)
		.get(reviewId, comparisonId, serviceReviewId);
	return Number(row?.cursor ?? 0);
}

function keepCursor(
	database: Database,
	{ reviewId, comparisonId }: MarkScope,
	{ serviceReviewId, cursor }: ReadEvents,
): void {
	database
		.prepare(
			`INSERT INTO cursors (review_id, comparison_id, service_review_id, cursor)
			VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET cursor = excluded.cursor`,
		)
		.run(reviewId, comparisonId, serviceReviewId, cursor);
}

/**
 * Forgets the places that a read doesn't go on from: all that another review of the service gave,
 * and those on the comparison when it's read from the start.
 */
function forgetPlaces(
	database: Database,
	{ reviewId, comparisonId }: MarkScope,
	{ serviceReviewId, after }: ReadEvents,
): void {
	const { changes } = database
		.prepare("DELETE FROM cursors WHERE review_id = ? AND service_review_id <> ?")
		.run(reviewId, serviceReviewId);
	if (changes > 0) {
		database.prepare("UPDATE events SET service_sequence = NULL WHERE review_id = ?").run(reviewId);
	} else if (after === 0) {
		database
			.prepare(
				`UPDATE events SET service_sequence = NULL
				WHERE review_id = ? AND record ->> '$.comparisonId' = ?`,
			)
			.run(reviewId, comparisonId);
	}
}

/** What giving events their place found. */
interface PlacedEvents {
	/** The sequence here of the last one. Unset when none is on this review. */
	last: number | undefined;
	/** The events that weren't here. */
	added: Array<ReviewEvent>;
}

/**
 * Gives each event its place in the service's order, and adds the ones that aren't here yet.
 */
function placeEvents(
	database: Database,
	reviewId: string,
	events: Array<ReviewEvent>,
): PlacedEvents {
	const find = database.prepare(
		"SELECT review_id, sequence FROM events WHERE actor_id = ? AND operation_id = ?",
	);
	const place = database.prepare(
		"UPDATE events SET service_sequence = ? WHERE review_id = ? AND sequence = ?",
	);
	let next = lastSequenceIn(database, reviewId) + 1;
	let last: number | undefined;
	const added: Array<ReviewEvent> = [];
	for (const event of events) {
		const { actorId, operationId, sequence: serviceSequence } = event;
		const row = find.get(actorId, operationId);
		if (row === undefined) {
			insertEvent(database, reviewId, { event: { ...event, sequence: next }, serviceSequence });
			added.push(event);
			last = next;
			next += 1;
		} else if (row.review_id === reviewId) {
			last = Number(row.sequence);
			place.run(serviceSequence, reviewId, last);
		}
		// An operation of another local review of the same pull request stays there.
	}
	return { last, added };
}

/** Adds an unmark for each mark that was taken off while its mark or its unmark wasn't sent. */
function sendUnmarks(
	database: Database,
	snapshotId: string,
	written: Array<ReviewMark>,
	newOperationId: () => string,
): void {
	for (const { reviewId, comparisonId, fileId, operationId, history } of written) {
		const entry = history.at(-1);
		if (entry?.kind !== "unmarked") {
			continue;
		}
		const { actorId, at } = entry;
		const isUnsent = [operationId, entry.operationId].some((id) =>
			isPending(database, { actorId, operationId: id }),
		);
		if (isUnsent) {
			appendEvent(database, reviewId, {
				operationId: newOperationId(),
				snapshotId,
				action: { kind: "unmark-file", fileId },
				actorId,
				reviewId,
				comparisonId,
				at,
			});
		}
	}
}

/** The reviews kept in an open `log.sqlite`. */
export function reviewStore(file: DatabaseFile): ReviewStore {
	const nameOf = (sequence: unknown, reviewId: string): string =>
		`The event ${sequence} of ${reviewId} in ${file.path}`;
	const eventsIn = (database: Database, reviewId: string): Array<KnownEvent> =>
		database
			.prepare(
				"SELECT sequence, service_sequence, record FROM events WHERE review_id = ? ORDER BY sequence",
			)
			.all(reviewId)
			.map(({ sequence, service_sequence: serviceSequence, record }) => ({
				event: readEvent(nameOf(sequence, reviewId), record),
				...(serviceSequence !== null && { serviceSequence: Number(serviceSequence) }),
			}));
	const snapshotQuery = "SELECT snapshot_id FROM reviews WHERE review_id = ?";
	/** One reviewer's marks on every comparison of a review. */
	const marksOf = (database: Database, reviewId: string, reviewerId: string): Array<ReviewMark> =>
		database
			.prepare(
				"SELECT file_id, record FROM marks WHERE review_id = ? AND reviewer_id = ? ORDER BY position",
			)
			.all(reviewId, reviewerId)
			.map(({ file_id: fileId, record }) =>
				readMark(`The mark on ${fileId} in ${file.path}`, record),
			);
	/** What a review is at, before it moves on, or nothing when it has no snapshot yet. */
	const leftBy = (
		database: Database,
		reviewId: string,
		reviewerId: string,
	): LeftReview | undefined => {
		const row = database
			.prepare(
				`SELECT snapshot_id, comparison_id FROM reviews
				JOIN comparisons USING (review_id, snapshot_id) WHERE review_id = ?`,
			)
			.get(reviewId);
		if (row === undefined) {
			return undefined;
		}
		return {
			snapshotId: String(row.snapshot_id),
			...(row.comparison_id !== null && { comparisonId: String(row.comparison_id) }),
			marks: marksOf(database, reviewId, reviewerId),
			events: inServiceOrder(eventsIn(database, reviewId)),
		};
	};
	return {
		async snapshotId(reviewId) {
			const row = await file.run((database) => database.prepare(snapshotQuery).get(reviewId));
			return row && String(row.snapshot_id);
		},
		async setSnapshotId(reviewId, snapshotId, { id, base, head }, carrier) {
			await file.transaction(async (database) => {
				const left = carrier && leftBy(database, reviewId, carrier.reviewerId);
				if (carrier !== undefined && left !== undefined) {
					const { reviewerId } = carrier;
					const marks = await carrier.carry(left);
					writeMarks(database, { reviewId, reviewerId, comparisonId: id }, marks);
					sendUnmarks(database, snapshotId, marks, carrier.newOperationId);
				}
				database
					.prepare(
						`INSERT INTO reviews (review_id, snapshot_id) VALUES (?, ?)
						ON CONFLICT DO UPDATE SET snapshot_id = excluded.snapshot_id`,
					)
					.run(reviewId, snapshotId);
				// Taken out first, so a comparison the review returns to goes after the others.
				database
					.prepare(
						"DELETE FROM comparisons WHERE review_id = ? AND (comparison_id = ? OR snapshot_id = ?)",
					)
					.run(reviewId, id, snapshotId);
				database
					.prepare(
						`INSERT INTO comparisons (review_id, snapshot_id, comparison_id, base, head)
						VALUES (?, ?, ?, ?, ?)`,
					)
					.run(reviewId, snapshotId, id, base, head);
			});
		},
		async comparisons(reviewId) {
			const rows = await file.run((database) =>
				database
					.prepare(
						`SELECT snapshot_id, comparison_id, base, head FROM comparisons
						WHERE review_id = ? ORDER BY position`,
					)
					.all(reviewId),
			);
			return rows.map(({ snapshot_id: snapshotId, comparison_id: id, base, head }) => ({
				snapshotId: String(snapshotId),
				...(id !== null && {
					comparison: {
						id: String(id),
						...(base !== null && { base: String(base) }),
						...(head !== null && { head: String(head) }),
					},
				}),
			}));
		},
		cursor: (on, serviceReviewId) =>
			file.run((database) => cursorIn(database, on, serviceReviewId)),
		takeIn: (scope, read, content, takeOff) =>
			file.transaction(async (database) => {
				const { reviewId } = scope;
				const { after } = read;
				const cursor = cursorIn(database, scope, read.serviceReviewId);
				if (cursor < after) {
					// Another run began again at 0 meanwhile, so what comes before these may not be here.
					return undefined;
				}
				const before = eventsIn(database, reviewId);
				forgetPlaces(database, scope, read);
				const { last, added } = placeEvents(database, reviewId, read.events);
				keepCursor(database, scope, {
					...read,
					cursor: after === 0 ? read.cursor : Math.max(cursor, read.cursor),
				});

				const events = inServiceOrder(eventsIn(database, reviewId));
				const isSame = isDeepStrictEqual(events, inServiceOrder(before));
				if (isSame && after > 0) {
					return undefined;
				}
				const areMarksSame = await marksWithin(database, file.path).transaction(
					scope,
					async (marks) => {
						const held = await marks.list();
						const byFile = new Map(held.map((mark) => [mark.fileId, mark]));
						const made = await replayMarks(scope, events, held, content);
						const changed = made.filter(
							(mark) => !isDeepStrictEqual(byFile.get(mark.fileId), mark),
						);
						// Not through `marks`, which would record each one as something to send.
						writeMarks(database, scope, changed);
						return changed.length === 0;
					},
				);
				if (takeOff !== undefined && added.length > 0) {
					const elsewhere = added.filter((event) => event.comparisonId !== scope.comparisonId);
					const marks = marksOf(database, reviewId, scope.reviewerId);
					for (const mark of await takeOff(elsewhere, { marks, events })) {
						writeMarks(database, { ...scope, comparisonId: mark.comparisonId }, [mark]);
					}
				}
				return isSame && areMarksSame ? undefined : last;
			}),
		takeMarks: (scope, hosted, areRuledOn) =>
			file.transaction((database) => {
				const { reviewId, reviewerId, comparisonId } = scope;
				const marked = new Set(
					marksOf(database, reviewId, reviewerId).flatMap((mark) =>
						mark.comparisonId === comparisonId && isActive(mark) ? [mark.fileId] : [],
					),
				);
				const waiting = pendingFileIds(database, reviewId);
				const find = database.prepare(
					"SELECT 1 FROM events WHERE actor_id = ? AND operation_id = ?",
				);
				const missing = hosted.filter(
					(mark) =>
						isActive(mark) &&
						!marked.has(mark.fileId) &&
						!waiting.has(mark.fileId) &&
						!(areRuledOn && find.get(reviewerId, mark.operationId) !== undefined),
				);
				writeMarks(database, scope, missing);
				return missing.length > 0;
			}),
		transaction: (reviewId, work) =>
			file.transaction(async (database) => {
				const guard = transactionGuard("events");
				const known = eventsIn(database, reviewId);
				const snapshot = database.prepare(snapshotQuery).get(reviewId);
				const held: ReviewLog = {
					snapshotId: snapshot && String(snapshot.snapshot_id),
					marks: {
						transaction: async (scope, change) => {
							guard.check();
							return marksWithin(database, file.path).transaction(scope, change);
						},
					},
					events: inServiceOrder(known),
					async eventOf({ actorId, operationId }) {
						guard.check();
						const row = database
							.prepare(
								"SELECT review_id, sequence, record FROM events WHERE actor_id = ? AND operation_id = ?",
							)
							.get(actorId, operationId);
						return row && readEvent(nameOf(row.sequence, String(row.review_id)), row.record);
					},
					async append(given) {
						guard.check();
						return appendEvent(database, reviewId, given);
					},
				};
				try {
					return await work(held);
				} finally {
					guard.end();
				}
			}),
	};
}

/** What two anchors at one place share: the file, and the side and first line if it's on lines. */
const placeOf = ({ fileId, target }: Anchor): string =>
	JSON.stringify(target.kind === "file" ? [fileId] : [fileId, target.side, target.startLine]);

/** The drafts kept in an open `log.sqlite`. */
export function draftStore(file: DatabaseFile): DraftStore {
	const columns = "review_id = ? AND reviewer_id = ? AND comparison_id = ?";
	return {
		async list({ reviewId, reviewerId, comparisonId }) {
			const rows = await file.run((database) =>
				database
					.prepare(`SELECT place, record FROM drafts WHERE ${columns} ORDER BY position`)
					.all(reviewId, reviewerId, comparisonId),
			);
			return rows.map((row) =>
				readRecord(`The draft at ${row.place} in ${file.path}`, () => {
					const { anchor, body } = JSON.parse(String(row.record));
					return { anchor: readDocument("anchor", anchor), body: String(body) };
				}),
			);
		},
		async keep({ reviewId, reviewerId, comparisonId }, { anchor, body }) {
			readRecord("The draft's anchor", () => readDocument("anchor", anchor));
			const place = placeOf(anchor);
			await file.run((database) => {
				if (body.trim() === "") {
					database
						.prepare(`DELETE FROM drafts WHERE ${columns} AND place = ?`)
						.run(reviewId, reviewerId, comparisonId, place);
					return;
				}
				database
					.prepare(
						`INSERT INTO drafts (review_id, reviewer_id, comparison_id, place, record)
						VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET record = excluded.record`,
					)
					.run(reviewId, reviewerId, comparisonId, place, JSON.stringify({ anchor, body }));
			});
		},
		count: () =>
			file.run((database) =>
				Number(database.prepare("SELECT count(*) AS drafts FROM drafts").get()?.drafts),
			),
	};
}
