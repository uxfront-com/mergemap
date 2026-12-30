import { InvalidDocumentError, validate } from "@mergemap/contracts";
import type { RecordName, Records } from "@mergemap/contracts";

import { StoreError } from "./error";

/**
 * Reads a record, and names it in the error when it isn't valid.
 *
 * @param name What the record is, to start the message with.
 */
export function readRecord<T>(name: string, read: () => T): T {
	try {
		return read();
	} catch (error) {
		// Text that isn't JSON is a `SyntaxError`.
		if (error instanceof InvalidDocumentError || error instanceof SyntaxError) {
			throw new StoreError("invalid-record", `${name} can't be used. ${error.message}`, {
				cause: error,
			});
		}
		throw error;
	}
}

/** @throws InvalidDocumentError for a document the contract refuses. */
export function readDocument<N extends RecordName>(record: N, document: unknown): Records[N] {
	const result = validate(record, document);
	if (!result.ok) {
		throw new InvalidDocumentError(record, result.issues);
	}
	return result.value;
}
