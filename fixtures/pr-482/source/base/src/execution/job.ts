/** Work the engine was asked to do: one step of one workflow. */
export interface Job {
	id: string;
	workflow: string;
	step: string;
}

/** The ID of the job that runs a step, the same each time it is asked for. */
export function jobId(workflow: string, step: string): string {
	return `${workflow}/${step}`;
}
