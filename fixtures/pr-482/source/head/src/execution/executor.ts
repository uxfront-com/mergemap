import { setTimeout as sleep } from "node:timers/promises";

import { backoff } from "./backoff";
import { canRetry } from "./retryPolicy";
import { bookNextRun } from "./scheduler";
import { metrics } from "../observability/metrics";

/** What a step of a workflow gives when it ends well. */
export type StepOutput = Record<string, string | number | boolean | null>;

/** One step to run, and the runs of it that already failed. */
export interface Step {
	id: string;
	workflow: string;
	failures: number;
	perform(signal: AbortSignal): Promise<StepOutput>;
}

/** How a run ended. */
export type Outcome =
	| { status: "succeeded"; output: StepOutput }
	| { status: "failed"; cause: unknown }
	| { status: "retrying"; after: number }
	| { status: "cancelled" };

/** Runs steps, and keeps the handle that cancels each one while it runs. */
export class Executor {
	readonly #running = new Map<string, AbortController>();

	/** The steps that run now, or wait to run again. */
	get active(): Array<string> {
		return [...this.#running.keys()];
	}

	/** Cancels a step. One that isn't running is left alone. */
	cancel(stepId: string): void {
		this.#running.get(stepId)?.abort();
	}

	/** Runs a step to its outcome. It never throws for a step that fails. */
	async run(step: Step): Promise<Outcome> {
		const controller = new AbortController();
		this.#running.set(step.id, controller);
		const startedAt = performance.now();
		try {
			const outcome = await this.#attempt(step, controller.signal);
			metrics.count(`step.${outcome.status}`, { workflow: step.workflow });
			return outcome;
		} finally {
			this.#running.delete(step.id);
			metrics.record("step.duration", performance.now() - startedAt, {
				workflow: step.workflow,
			});
		}
	}

	async #attempt(step: Step, signal: AbortSignal): Promise<Outcome> {
		if (signal.aborted) {
			return { status: "cancelled" };
		}
		try {
			return { status: "succeeded", output: await step.perform(signal) };
		} catch (cause) {
			// A step that stops because it was cancelled didn't fail.
			if (signal.aborted) {
				return { status: "cancelled" };
			}
			return this.#recover(step, cause);
		}
	}

	/**
	 * Decides what follows a failure. A failure the policy gives up on ends the step. Any other
	 * one waits for its turn, then books the next run.
	 */
	async #recover(step: Step, cause: unknown): Promise<Outcome> {
		const failures = step.failures + 1;
		if (!canRetry(step, cause)) {
			return { status: "failed", cause };
		}

		const after = backoff(failures);
		metrics.record("step.backoff", after, { workflow: step.workflow });

		// The step stays in `active` while it waits, so the workspace can show it and a
		// person can cancel it.
		await sleep(after);

		await bookNextRun(step.id, failures);
		return { status: "retrying", after };
	}
}
