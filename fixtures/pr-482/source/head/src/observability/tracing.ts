import { metrics } from "./metrics";

/**
 * Runs some work, and records how long it took under its name.
 *
 * @param failures How many runs of the same work failed before, so a retry has a span of its own.
 */
export async function traced<T>(
	name: string,
	work: () => Promise<T>,
	failures = 0,
): Promise<T> {
	const startedAt = performance.now();
	try {
		return await work();
	} finally {
		const run = String(failures + 1);
		metrics.record("span.duration", performance.now() - startedAt, { name, run });
	}
}
