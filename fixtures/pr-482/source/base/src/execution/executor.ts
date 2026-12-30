import { metrics } from "../observability/metrics";

/** What a step of a workflow gives when it ends well. */
export type StepOutput = Record<string, string | number | boolean | null>;

/** One step to run. */
export interface Step {
	id: string;
	workflow: string;
	perform(signal: AbortSignal): Promise<StepOutput>;
}

/** How a run ended. */
export type Outcome =
	| { status: "succeeded"; output: StepOutput }
	| { status: "failed"; cause: unknown }
	| { status: "cancelled" };

/** Runs steps, and keeps the handle that cancels each one while it runs. */
export class Executor {
	readonly #running = new Map<string, AbortController>();

	/** The steps that run now. */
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
			return { status: "failed", cause };
		}
	}
}
