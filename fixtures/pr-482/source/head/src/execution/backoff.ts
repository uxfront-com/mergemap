/** Milliseconds before the second run of a step. */
const firstWait = 500;

/** The longest wait, in milliseconds. */
const longestWait = 30_000;

/** How much of a wait is left to chance, so steps that fail together don't run together. */
const jitter = 0.2;

/** Milliseconds to wait after this many failures. Each wait is twice the one before. */
export function backoff(failures: number): number {
	const wait = Math.min(firstWait * 2 ** (failures - 1), longestWait);
	return Math.round(wait * (1 - jitter * Math.random()));
}
