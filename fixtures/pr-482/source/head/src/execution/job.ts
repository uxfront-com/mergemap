/** Work that may have been tried before. */
export interface Attempted {
	/** How many runs of it failed. */
	failures: number;
}

/** Work the engine was asked to do: one step of one workflow. */
export interface Job extends Attempted {
	id: string;
	workflow: string;
	step: string;
}

/** A failure another run can't fix, like a setting that is missing. */
export class PermanentError extends Error {
	override readonly name = "PermanentError";
}

/** Whether running the job again is pointless. */
export function isPermanent(cause: unknown): boolean {
	return cause instanceof PermanentError;
}

/** The ID of the job that runs a step, the same each time it is asked for. */
export function jobId(workflow: string, step: string): string {
	return `${workflow}/${step}`;
}
