/** A request to run one step. */
export interface RunRequest {
	stepId: string;
}

/** Reads a request's body, or gives nothing when it isn't a request to run a step. */
export function readRunRequest(body: unknown): RunRequest | undefined {
	if (typeof body !== "object" || body === null || !("stepId" in body)) {
		return undefined;
	}
	const { stepId } = body;
	return typeof stepId === "string" && stepId !== "" ? { stepId } : undefined;
}
