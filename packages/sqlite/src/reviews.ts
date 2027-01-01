import type { Anchor, Comparison, ReviewEvent } from "@mergemap/contracts";
import type { MarkScope, MarkStore } from "@mergemap/review";

import type { DatabaseFile } from "./database";
import { StoreError } from "./error";
import { marksWithin, readEvent, transactionGuard } from "./log";
import type { Operation } from "./log";
import { readDocument, readRecord } from "./record";

/** One review inside a transaction, as no other writer can change it meanwhile. */
export interface ReviewLog {
	/** The review's current snapshot, or nothing before the first one is set. */
	snapshotId: string | undefined;
	/** The marks, as a part of this transaction. */
	marks: MarkStore;
	/** Every reviewer's events on the review, by sequence. */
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

/** What was done on each review, and which snapshot it is at. */
export interface ReviewStore {
	/** The ID of a review's current snapshot, which the cache may no longer hold. */
	snapshotId(reviewId: string): Promise<string | undefined>;
	/** Makes a snapshot the review's current one, and its comparison the review's latest. */
	setSnapshotId(
		reviewId: string,
		snapshotId: string,
		comparison: Pick<Comparison, "id" | "base" | "head">,
	): Promise<void>;
	/** Each comparison a review had, once, from the oldest to the latest. */
	comparisons(reviewId: string): Promise<Array<SavedComparison>>;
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

/** The reviews kept in an open `log.sqlite`. */
export function reviewStore(file: DatabaseFile): ReviewStore {
	const nameOf = (sequence: unknown, reviewId: string): string =>
		`The event ${sequence} of ${reviewId} in ${file.path}`;
	const snapshotQuery = "SELECT snapshot_id FROM reviews WHERE review_id = ?";
	return {
		async snapshotId(reviewId) {
			const row = await file.run((database) => database.prepare(snapshotQuery).get(reviewId));
			return row && String(row.snapshot_id);
		},
		async setSnapshotId(reviewId, snapshotId, { id, base, head }) {
			await file.transaction(async (database) => {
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
		transaction: (reviewId, work) =>
			file.transaction(async (database) => {
				const guard = transactionGuard("events");
				const events = database
					.prepare("SELECT sequence, record FROM events WHERE review_id = ? ORDER BY sequence")
					.all(reviewId)
					.map((row) => readEvent(nameOf(row.sequence, reviewId), row.record));
				const snapshot = database.prepare(snapshotQuery).get(reviewId);
				let last = events.at(-1)?.sequence ?? 0;
				const held: ReviewLog = {
					snapshotId: snapshot && String(snapshot.snapshot_id),
					marks: {
						transaction: async (scope, change) => {
							guard.check();
							return marksWithin(database, file.path).transaction(scope, change);
						},
					},
					events,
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
						const event: ReviewEvent = { ...given, sequence: last + 1 };
						const { actorId, operationId } = event;
						const name = `The event of ${operationId}`;
						readRecord(name, () => readDocument("review-event", event));
						if (event.reviewId !== reviewId) {
							throw new StoreError("invalid-record", `${name} isn't on the review ${reviewId}.`);
						}
						database
							.prepare(
								`INSERT INTO events (review_id, sequence, actor_id, operation_id, record)
								VALUES (?, ?, ?, ?, ?)`,
							)
							.run(reviewId, event.sequence, actorId, operationId, JSON.stringify(event));
						// An event that wrote marks is there already, from the marks.
						database
							.prepare(
								`INSERT INTO operations (actor_id, operation_id, marks) VALUES (?, ?, '[]')
								ON CONFLICT DO NOTHING`,
							)
							.run(actorId, operationId);
						last = event.sequence;
						return event;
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
