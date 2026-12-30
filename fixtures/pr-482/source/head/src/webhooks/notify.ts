import type { Outcome } from "../execution/executor";

/** Sends a message to the address a workflow gave. */
export type Send = (message: { stepId: string; status: Outcome["status"] }) => Promise<void>;

/** Tells a workflow's webhook how a step ended. A step that runs again hasn't ended yet. */
export async function notify(stepId: string, outcome: Outcome, send: Send): Promise<void> {
	if (outcome.status === "retrying") {
		return;
	}
	await send({ stepId, status: outcome.status });
}
