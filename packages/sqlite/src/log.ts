import { isDeepStrictEqual } from "node:util";

import type { ReviewMark } from "@mergemap/contracts";
import type { MarkScope, MarkStore, MarkTransaction } from "@mergemap/review";

import type { Database, DatabaseFile } from "./database";
import { StoreError } from "./error";
import { readMark, readRecord } from "./record";

/** What names one thing a reviewer did. */
export interface Operation {
	actorId: string;
	operationId: string;
}

/** Something a reviewer did that hasn't been sent: the marks one operation wrote. */
export interface PendingAction extends Operation {
	kind: "marks";
	marks: Array<ReviewMark>;
}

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
		return (Array.isArray(documents) ? documents : [documents]).map(readMark);
	});
}

/** A mark, and the operation that wrote it. */
interface WrittenMark extends Operation {
	mark: ReviewMark;
}

/** Refuses a mark that isn't valid, isn't the scope's or doesn't say which operation wrote it. */
function checkMark(mark: ReviewMark, scope: MarkScope): WrittenMark {
	const name = `The mark on ${mark.fileId}`;
	readRecord(name, () => readMark(mark));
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
function actionsOf(written: Array<WrittenMark>): Array<PendingAction> {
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
function record(database: Database, action: PendingAction, path: string): void {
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

/** The marks kept in an open `log.sqlite`. Writing one records the action that has to be sent. */
export function markStore(file: DatabaseFile): MarkStore {
	return {
		transaction: (scope, work) =>
			file.transaction(async (database) => {
				const { reviewId, reviewerId, comparisonId } = scope;
				const written: Array<WrittenMark> = [];
				let ended = false;
				const checkOpen = () => {
					if (ended) {
						throw new Error("This transaction has ended. Its marks can't be read or written.");
					}
				};
				const marks: MarkTransaction = {
					async list() {
						checkOpen();
						return database
							.prepare(
								`SELECT file_id, record FROM marks
								WHERE review_id = ? AND reviewer_id = ? AND comparison_id = ? ORDER BY position`,
							)
							.all(reviewId, reviewerId, comparisonId)
							.map((row) =>
								readRecord(`The mark on ${row.file_id} in ${file.path}`, () =>
									readMark(JSON.parse(String(row.record))),
								),
							);
					},
					async put(given) {
						checkOpen();
						const checked = given.map((mark) => checkMark(mark, scope));
						const upsert = database.prepare(
							`INSERT INTO marks (review_id, reviewer_id, comparison_id, file_id, record)
							VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET record = excluded.record`,
						);
						for (const entry of checked) {
							const { mark } = entry;
							upsert.run(reviewId, reviewerId, comparisonId, mark.fileId, JSON.stringify(mark));
							written.push(entry);
						}
					},
				};
				try {
					const result = await work(marks);
					for (const action of actionsOf(written)) {
						record(database, action, file.path);
					}
					return result;
				} finally {
					ended = true;
				}
			}),
	};
}

/** The unsent actions kept in an open `log.sqlite`. */
export function pendingLog(file: DatabaseFile): PendingLog {
	return {
		async list() {
			const rows = await file.run((database) =>
				database
					.prepare("SELECT actor_id, operation_id, marks FROM operations ORDER BY sequence")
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
					const marks = readMarks(entryName(operation, file.path), row.marks);
					actions.push({ kind: "marks", ...operation, marks });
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
 * Removes every mark and action. Their text stays on the disk until the file is scrubbed.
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
		database.exec("DELETE FROM operations; DELETE FROM marks;");
	});
}
