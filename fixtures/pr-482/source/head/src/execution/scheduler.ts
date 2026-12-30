import type { Job } from "./job";
import { queue } from "./queue";
import { database } from "../storage/database";
import { metrics } from "../observability/metrics";

/**
 * Hands a job that failed back to the queue as its next attempt. Only the worker that claims
 * the attempt publishes it, so two workers that saw the same failure schedule one retry.
 */
async function dispatch(job: Job): Promise<void> {
	const claimed = await database.claim(job.id, job.attempt);
	if (claimed === null) {
		return;
	}
	metrics.count("job.retried", { workflow: job.workflowId });
	await queue.publish({ ...job, attempt: job.attempt + 1 });
}

export const scheduler = { dispatch };
