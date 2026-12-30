import { backoff } from "./backoff";
import type { Job, JobResult } from "./job";
import { canRetry } from "./retryPolicy";
import { scheduler } from "./scheduler";
import { metrics } from "../observability/metrics";

/** What runs one step of a workflow. */
export interface Worker {
	run(job: Job): Promise<JobResult>;
}

/** What the executor needs from the clock, so a test can move time itself. */
export interface Clock {
	now(): Date;
	wait(milliseconds: number): Promise<void>;
}

const systemClock: Clock = {
	now: () => new Date(),
	wait: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

export interface ExecutorOptions {
	worker: Worker;
	clock?: Clock;
}

/** A job that ended without a result. */
export class JobFailedError extends Error {
	override readonly name = "JobFailedError";

	constructor(
		readonly job: Job,
		readonly reason: unknown,
	) {
		super(`Job ${job.id} failed on attempt ${job.attempt}.`);
	}
}

function fail(job: Job, reason: unknown): never {
	metrics.count("job.failed", { workflow: job.workflowId });
	throw new JobFailedError(job, reason);
}

function succeed(job: Job, result: JobResult): JobResult {
	metrics.count("job.succeeded", { workflow: job.workflowId });
	if (job.attempt > 0) {
		metrics.count("job.recovered", { workflow: job.workflowId });
	}
	return result;
}

/** Whether a job was cancelled at or before a moment. */
function isCancelled(job: Job, at: Date): boolean {
	return job.cancelledAt !== undefined && job.cancelledAt <= at;
}

export function createExecutor({ worker, clock = systemClock }: ExecutorOptions) {
	/**
	 * Runs a job once. A failure the policy allows is handed back to the scheduler after the
	 * backoff delay, and any other failure ends the execution.
	 */
	async function execute(job: Job): Promise<JobResult | undefined> {
		if (isCancelled(job, clock.now())) {
			return undefined;
		}

		let result: JobResult;
		try {
			result = await worker.run(job);
		} catch (error) {
			return retry(job, error);
		}
		return succeed(job, result);
	}

	async function retry(job: Job, error: unknown): Promise<undefined> {
		if (!canRetry(job, error)) {
			fail(job, error);
		}

		const delay = backoff(job.attempt);
		metrics.record("job.backoff", delay, { workflow: job.workflowId });

		// The job can be cancelled while this waits, and a cancelled job has to stay
		// out of the queue.
		await clock.wait(delay);

		await scheduler.dispatch(job);
		return undefined;
	}

	return { execute };
}
