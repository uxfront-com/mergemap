import type { ReviewMark } from "@mergemap/contracts";

import type { MarkScope, MarkStore } from "./ports";

const scopeKey = ({ reviewId, reviewerId, comparisonId }: MarkScope): string =>
	JSON.stringify([reviewId, reviewerId, comparisonId]);

/**
 * A mark store in memory. Its transactions run one at a time, and one that throws writes nothing.
 *
 * @param initial The marks it starts from, of any number of reviewers and comparisons.
 */
export function memoryMarkStore(
	initial: Array<ReviewMark> = [],
): MarkStore & { marks(scope: MarkScope): Array<ReviewMark> } {
	const scopes = new Map<string, Map<string, ReviewMark>>();
	for (const mark of initial) {
		const key = scopeKey(mark);
		scopes.set(key, (scopes.get(key) ?? new Map()).set(mark.fileId, mark));
	}
	let last: Promise<unknown> = Promise.resolve();
	return {
		marks: (scope) => [...(scopes.get(scopeKey(scope))?.values() ?? [])],
		transaction(scope, work) {
			const run = async () => {
				const key = scopeKey(scope);
				const draft = new Map(scopes.get(key));
				const result = await work({
					list: async () => [...draft.values()],
					put: async (marks) => {
						for (const mark of marks) {
							draft.set(mark.fileId, mark);
						}
					},
				});
				scopes.set(key, draft);
				return result;
			};
			const next = last.then(run, run);
			last = next.catch(() => undefined);
			return next;
		},
	};
}
