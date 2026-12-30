/** Why an analysis gave no result, for a caller that handles one cause apart from the rest. */
export type AnalyzerErrorCode =
	| "unsupported-platform"
	| "engine-missing"
	| "too-large"
	| "cancelled"
	| "timed-out"
	| "read-failed"
	| "failed"
	| "crashed"
	| "invalid-answer";

/** An analysis with no result. Its message never quotes source, and `log` can. */
export class AnalyzerError extends Error {
	override readonly name = "AnalyzerError";
	/** The last 64 KiB of the engine's standard error, or nothing when it didn't start. */
	readonly log: string;

	constructor(
		readonly code: AnalyzerErrorCode,
		message: string,
		{ log = "", cause }: { log?: string; cause?: unknown } = {},
	) {
		super(message, cause === undefined ? undefined : { cause });
		this.log = log;
	}
}
