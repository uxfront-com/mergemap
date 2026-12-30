/** A request to run one step. */
export interface RunRequest {
	stepId: string;
	/** How many runs of the step failed before this one. */
	failures: number;
}

/** Reads a request's body, or gives nothing when it isn't a request to run a step. */
export function readRunRequest(body: unknown): RunRequest | undefined {
	if (typeof body !== "object" || body === null || !("stepId" in body)) {
		return undefined;
	}
	const { stepId } = body;
	const failures = "failures" in body ? Number(body.failures) : 0;
	if (typeof stepId !== "string" || stepId === "" || !Number.isInteger(failures) || failures < 0) {
		return undefined;
	}
	return { stepId, failures };
}
