import { isPermanent } from "./job";
import type { Attempted } from "./job";

/** How many times a step runs before it fails for good. */
const maxRuns = 4;

/** Whether a step that just failed may run again. */
export function canRetry(step: Attempted, cause: unknown): boolean {
	// The failure that just happened isn't in `failures` yet.
	const runs = step.failures + 1;
	return runs < maxRuns && !isPermanent(cause);
}
