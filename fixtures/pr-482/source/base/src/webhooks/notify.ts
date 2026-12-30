import type { Outcome } from "../execution/executor";

/** Sends a message to the address a workflow gave. */
export type Send = (message: { stepId: string; status: Outcome["status"] }) => Promise<void>;

/** Tells a workflow's webhook how a step ended. */
export async function notify(stepId: string, outcome: Outcome, send: Send): Promise<void> {
	await send({ stepId, status: outcome.status });
}
