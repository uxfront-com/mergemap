import { listDue } from "../queries/pending";
import type { DueRun } from "../queries/pending";
import { runStore } from "../storage/database";

/** Milliseconds between two looks at the table for runs whose time has come. */
const pollEvery = 250;

/** What starts a run once this process has reserved it. */
export type StartRun = (run: DueRun) => void;

/** Starts each due run that no other process reserved first. */
async function startDue(start: StartRun): Promise<void> {
	for (const run of await listDue(new Date())) {
		if (await runStore.reserve(run.jobId, run.failures)) {
			start(run);
		}
	}
}

/** Polls for due runs until the returned function is called. */
export function startPolling(start: StartRun): () => void {
	const timer = setInterval(() => void startDue(start), pollEvery);
	return () => clearInterval(timer);
}

/** Books the run that follows a failure, so any process may pick it up. */
export function bookNextRun(jobId: string, failures: number): Promise<void> {
	return runStore.book({ jobId, failures, dueAt: new Date() });
}
