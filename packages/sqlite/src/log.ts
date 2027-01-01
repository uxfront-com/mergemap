import { isDeepStrictEqual } from "node:util";

import type { ReviewEvent, ReviewMark } from "@mergemap/contracts";
import type { MarkScope, MarkStore, MarkTransaction } from "@mergemap/review";

import type { Database, DatabaseFile } from "./database";
import { StoreError } from "./error";
import { readDocument, readRecord } from "./record";

/** What names one thing a reviewer did. */
export interface Operation {
	actorId: string;
	operationId: string;
}

/** The marks one operation wrote, which haven't been sent. */
export interface PendingMarks extends Operation {
	kind: "marks";
	marks: Array<ReviewMark>;
}

/** A review event that hasn't been sent. It stands for any marks it wrote. */
export interface PendingEvent extends Operation {
	kind: "event";
	event: ReviewEvent;
}

/** Something a reviewer did that hasn't been sent. */
export type PendingAction = PendingMarks | PendingEvent;

/** The actions of one workspace that haven't been sent. */
export interface PendingLog {
	/** Unsent actions, oldest first, and an error for each entry that can't be read. */
	list(): Promise<{ actions: Array<PendingAction>; unreadable: Array<StoreError> }>;
	/** Removes an action once it has been received. An action that isn't pending is ignored. */
	acknowledge(operation: Operation): Promise<void>;
}

/** The marks a pending entry holds, checked. */
function readMarks(name: string, text: unknown): Array<ReviewMark> {
	return readRecord(name, () => {
		const documents: unknown = JSON.parse(String(text));
		// A value that isn't a list is read as one mark, which the contract refuses.
		return (Array.isArray(documents) ? documents : [documents]).map((mark) =>
			readDocument("review-mark", mark),
		);
	});
}

/** An event as it was saved, checked. */
export const readEvent = (name: string, text: unknown): ReviewEvent =>
	readRecord(name, () => readDocument("review-event", JSON.parse(String(text))));

/** A mark as it was saved, checked. */
export const readMark = (name: string, text: unknown): ReviewMark =>
	readRecord(name, () => readDocument("review-mark", JSON.parse(String(text))));

/** A mark, and the operation that wrote it. */
interface WrittenMark extends Operation {
	mark: ReviewMark;
}

/** Refuses a mark that isn't valid, isn't the scope's or doesn't say which operation wrote it. */
function checkMark(mark: ReviewMark, scope: MarkScope): WrittenMark {
	const name = `The mark on ${mark.fileId}`;
	readRecord(name, () => readDocument("review-mark", mark));
	if (
		mark.reviewId !== scope.reviewId ||
		mark.reviewerId !== scope.reviewerId ||
		mark.comparisonId !== scope.comparisonId
	) {
		throw new StoreError("invalid-record", `${name} isn't one of the marks being written.`);
	}
	const event = mark.history.at(-1);
	if (event === undefined) {
		throw new StoreError("invalid-record", `${name} has no event to say which operation wrote it.`);
	}
	return { actorId: event.actorId, operationId: event.operationId, mark };
}

/** One action for each operation, with the last mark it wrote for each file. */
function actionsOf(written: Array<WrittenMark>): Array<PendingMarks> {
	const actions = new Map<string, Operation & { marks: Map<string, ReviewMark> }>();
	for (const { actorId, operationId, mark } of written) {
		const key = JSON.stringify([actorId, operationId]);
		const action = actions.get(key) ?? { actorId, operationId, marks: new Map() };
		action.marks.set(mark.fileId, mark);
		actions.set(key, action);
	}
	return [...actions.values()].map((action) => ({
		kind: "marks",
		...action,
		marks: [...action.marks.values()],
	}));
}

const entryName = ({ actorId, operationId }: Operation, path: string): string =>
	`The unsent action ${operationId} of ${actorId} in ${path}`;

/** Adds an action to the log, unless the same one is already pending. */
function record(database: Database, action: PendingMarks, path: string): void {
	const { actorId, operationId } = action;
	const text = JSON.stringify(action.marks);
	const row = database
		.prepare("SELECT marks FROM operations WHERE actor_id = ? AND operation_id = ?")
		.get(actorId, operationId);
	if (row === undefined) {
		database
			.prepare("INSERT INTO operations (actor_id, operation_id, marks) VALUES (?, ?, ?)")
			.run(actorId, operationId, text);
		return;
	}
	const pending = readMarks(entryName(action, path), row.marks);
	const written: Array<unknown> = JSON.parse(text);
	if (!written.every((mark) => pending.some((other) => isDeepStrictEqual(mark, other)))) {
		throw new StoreError(
			"operation-reused",
			`The operation ${operationId} of ${actorId} hasn't been sent yet, so it can't write a different mark.`,
		);
	}
}

/** Whether an operation is still to be sent. */
export const isPending = (database: Database, { actorId, operationId }: Operation): boolean =>
	database
		.prepare("SELECT 1 FROM operations WHERE actor_id = ? AND operation_id = ?")
		.get(actorId, operationId) !== undefined;

/** The files of a review that an unsent action marked or unmarked, on any comparison. */
export const pendingFileIds = (database: Database, reviewId: string): Set<string> =>
	new Set(
		database
			.prepare(
				// An entry that can't be read names no file, and `list` reports it.
				`SELECT value ->> '$.fileId' AS file_id
				FROM operations, json_each(CASE WHEN json_valid(marks) THEN marks ELSE '[]' END)
				WHERE value ->> '$.reviewId' = ?
				UNION
				SELECT record ->> '$.action.fileId' AS file_id
				FROM operations JOIN events USING (actor_id, operation_id)
				WHERE review_id = ? AND json_valid(record) AND file_id IS NOT NULL`,
			)
			.all(reviewId, reviewId)
			.map((row) => String(row.file_id)),
	);

/** Refuses to go on once a transaction has ended, when a write would land outside it. */
export function transactionGuard(what: string) {
	let ended = false;
	return {
		check(): void {
			if (ended) {
				throw new Error(`This transaction has ended. Its ${what} can't be read or written.`);
			}
		},
		end(): void {
			ended = true;
		},
	};
}

/** Writes marks over the scope's own for the same files, and records no action that has to be sent. */
export function writeMarks(
	database: Database,
	scope: MarkScope,
	given: Array<ReviewMark>,
): Array<WrittenMark> {
	const { reviewId, reviewerId, comparisonId } = scope;
	const checked = given.map((mark) => checkMark(mark, scope));
	const upsert = database.prepare(
		`INSERT INTO marks (review_id, reviewer_id, comparison_id, file_id, record)
		VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET record = excluded.record`,
	);
	for (const { mark } of checked) {
		upsert.run(reviewId, reviewerId, comparisonId, mark.fileId, JSON.stringify(mark));
	}
	return checked;
}

/**
 * The marks as a part of a transaction that is already open on `log.sqlite`, so they land with the
 * rest of it. Writing one records the action that has to be sent.
 */
export const marksWithin = (database: Database, path: string): MarkStore => ({
	async transaction(scope, work) {
		const { reviewId, reviewerId, comparisonId } = scope;
		const written: Array<WrittenMark> = [];
		const guard = transactionGuard("marks");
		const marks: MarkTransaction = {
			async list() {
				guard.check();
				return database
					.prepare(
						`SELECT file_id, record FROM marks
						WHERE review_id = ? AND reviewer_id = ? AND comparison_id = ? ORDER BY position`,
					)
					.all(reviewId, reviewerId, comparisonId)
					.map((row) => readMark(`The mark on ${row.file_id} in ${path}`, row.record));
			},
			async put(given) {
				guard.check();
				for (const entry of writeMarks(database, scope, given)) {
					written.push(entry);
				}
			},
		};
		try {
			const result = await work(marks);
			for (const action of actionsOf(written)) {
				record(database, action, path);
			}
			return result;
		} finally {
			guard.end();
		}
	},
});

/** The marks kept in an open `log.sqlite`, each transaction one of the file's own. */
export const markStore = (file: DatabaseFile): MarkStore => ({
	transaction: (scope, work) =>
		file.transaction((database) => marksWithin(database, file.path).transaction(scope, work)),
});

/** The unsent actions kept in an open `log.sqlite`. */
export function pendingLog(file: DatabaseFile): PendingLog {
	return {
		async list() {
			const rows = await file.run((database) =>
				database
					.prepare(
						`SELECT operations.actor_id, operations.operation_id, marks, record FROM operations
						LEFT JOIN events USING (actor_id, operation_id) ORDER BY operations.sequence`,
					)
					.all(),
			);
			const actions: Array<PendingAction> = [];
			const unreadable: Array<StoreError> = [];
			for (const row of rows) {
				const operation = {
					actorId: String(row.actor_id),
					operationId: String(row.operation_id),
				};
				try {
					const name = entryName(operation, file.path);
					actions.push(
						row.record === null
							? { kind: "marks", ...operation, marks: readMarks(name, row.marks) }
							: { kind: "event", ...operation, event: readEvent(name, row.record) },
					);
				} catch (error) {
					if (!(error instanceof StoreError)) {
						throw error;
					}
					unreadable.push(error);
				}
			}
			return { actions, unreadable };
		},
		async acknowledge({ actorId, operationId }) {
			await file.run((database) =>
				database
					.prepare("DELETE FROM operations WHERE actor_id = ? AND operation_id = ?")
					.run(actorId, operationId),
			);
		},
	};
}

/**
 * Whether an open `log.sqlite` has a row in any of its tables. A comparison is never there without
 * an event of its review, or its current snapshot. A cursor is no work.
 */
export const holdsWork = (file: DatabaseFile): Promise<boolean> =>
	file.run((database) =>
		["operations", "marks", "events", "drafts", "reviews"].some(
			(table) => database.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get() !== undefined,
		),
	);

/**
 * Removes every mark, event, draft and action, which snapshot and comparisons each review had, and
 * where to read on from on the service, or the next sign-in would skip what came before it. Their
 * text stays on the disk until the file is scrubbed.
 *
 * @throws StoreError `unsent-actions` when there are some and `discardUnsent` is false.
 */
export async function eraseLog(file: DatabaseFile, discardUnsent: boolean): Promise<void> {
	await file.transaction((database) => {
		const unsent = Number(
			database.prepare("SELECT count(*) AS unsent FROM operations").get()?.unsent,
		);
		if (unsent > 0 && !discardUnsent) {
			throw new StoreError(
				"unsent-actions",
				`${file.path} has unsent actions (${unsent}), so nothing was erased.`,
			);
		}
		database.exec(
			"DELETE FROM operations; DELETE FROM marks; DELETE FROM events; DELETE FROM drafts; DELETE FROM reviews; DELETE FROM comparisons; DELETE FROM cursors;",
		);
	});
}
