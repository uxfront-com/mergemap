/** Why a snapshot wasn't made, for a caller that handles one cause apart from the rest. */
export type SnapshotErrorCode =
	/** The engine's messages stop before `complete`. */
	| "incomplete"
	/** The engine says it failed. */
	| "failed"
	/** A message names a file or a place that isn't in the comparison. */
	| "invalid-evidence"
	/** A file's text was there when the comparison was read, and can't be read now. */
	| "missing-text";

/** A snapshot that can't be made. Nothing is saved when it's thrown. */
export class SnapshotError extends Error {
	override readonly name = "SnapshotError";

	constructor(
		readonly code: SnapshotErrorCode,
		message: string,
	) {
		super(message);
	}
}
