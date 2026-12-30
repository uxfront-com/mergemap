import { metrics } from "./metrics";

/** Runs some work, and records how long it took under its name. */
export async function traced<T>(name: string, work: () => Promise<T>): Promise<T> {
	const startedAt = performance.now();
	try {
		return await work();
	} finally {
		metrics.record("span.duration", performance.now() - startedAt, { name });
	}
}
