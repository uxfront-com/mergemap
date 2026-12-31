import type { Review } from "./provider";

/** Which of the commits is open, like `3 of 7`, or nothing at the whole pull request. */
export function commitPlace({ manifest, full, commits }: Review): string | undefined {
	const { id } = manifest.comparison;
	const place = commits?.findIndex(({ comparisonId }) => comparisonId === id) ?? -1;
	return id === full.comparison.id || place < 0 ? undefined : `${place + 1} of ${commits?.length}`;
}
