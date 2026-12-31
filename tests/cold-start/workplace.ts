import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** What a command starts and writes outside the checkout, so that all of it can end at once. */
export interface Workplace {
	/** A folder of its own, outside every checkout. */
	folder: string;
	/** Has something end with the workplace, and gives a way to end it sooner. It ends once. */
	owns(end: () => Promise<void> | void): () => Promise<void>;
	/** Ends everything it still owns, then removes the folder. */
	close(): Promise<void>;
}

/**
 * Makes a workplace. Close it in a hook: an interrupted test never reaches its own `finally`, and
 * the folder holds credentials.
 */
export function openWorkplace(): Workplace {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "mergemap-cold-")));
	const owned = new Set<() => Promise<void>>();
	return {
		folder,
		owns(end) {
			let ending: Promise<void> | undefined;
			const endOnce = (): Promise<void> => (ending ??= (async () => end())());
			owned.add(endOnce);
			return endOnce;
		},
		async close() {
			const ended = await Promise.allSettled([...owned].map((end) => end()));
			rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
			for (const result of ended) {
				if (result.status === "rejected") {
					throw result.reason;
				}
			}
		},
	};
}
