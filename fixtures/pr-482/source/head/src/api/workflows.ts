import { Executor } from "../execution/executor";
import type { Step } from "../execution/executor";
import { accepted, failure, success } from "./response";
import type { Reply } from "./response";
import { readRunRequest } from "./schema";

const executor = new Executor();

/** Finds a workflow's step by its ID, or nothing when there is none. */
export type FindStep = (stepId: string) => Omit<Step, "failures"> | undefined;

/** Runs one step of a workflow, and answers with how it ended or when it runs again. */
export async function runStep(body: unknown, find: FindStep): Promise<Reply> {
	const request = readRunRequest(body);
	if (request === undefined) {
		return failure(400, "The request names no step, or a count of failures that isn't one.");
	}
	const step = find(request.stepId);
	if (step === undefined) {
		return failure(404, `There is no step ${request.stepId}.`);
	}
	const outcome = await executor.run({ ...step, failures: request.failures });
	if (outcome.status === "retrying") {
		return accepted({ status: outcome.status, after: outcome.after });
	}
	return outcome.status === "failed"
		? failure(500, `The step ${step.id} failed.`)
		: success({ status: outcome.status });
}

/** Cancels a step that runs now, or waits to run again. */
export function cancelStep(stepId: string): Reply {
	executor.cancel(stepId);
	return success({ status: "cancelled" });
}
