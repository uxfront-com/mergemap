/** What went wrong in a store, for a caller that acts on it. */
export type StoreErrorCode =
	| "newer-store"
	| "unreadable-log"
	| "invalid-record"
	| "operation-reused"
	| "unsent-actions"
	| "busy";

/** A store that can't do what it was asked. Its message names the file or the record. */
export class StoreError extends Error {
	override readonly name = "StoreError";

	constructor(
		readonly code: StoreErrorCode,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
	}
}
