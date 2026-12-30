import { listDue } from "../queries/pending";
import type { DueRun } from "../queries/pending";

/** Milliseconds between two looks at the table for runs whose time has come. */
const pollEvery = 1000;

/** What starts a run whose time has come. */
export type StartRun = (run: DueRun) => void;

/** Starts each due run. */
async function startDue(start: StartRun): Promise<void> {
	for (const run of await listDue(new Date())) {
		start(run);
	}
}

/** Polls for due runs until the returned function is called. */
export function startPolling(start: StartRun): () => void {
	const timer = setInterval(() => void startDue(start), pollEvery);
	return () => clearInterval(timer);
}
