import type { CheckRun } from "@mergemap/contracts";

/** A finding that a reviewer resolved, and the check it rested on that says something else now. */
export interface ReopenedFinding {
	evidenceId: string;
	/** The check's name. */
	check: string;
	/** The result of each check with that name, sorted. There is usually one. */
	before: Array<CheckRun["result"]>;
	/** The same for now. None when the check is gone. */
	now: Array<CheckRun["result"]>;
}

const resultsOf = (checks: Array<CheckRun>, name: string): Array<CheckRun["result"]> =>
	checks.flatMap((check) => (check.name === name ? [check.result] : [])).sort();

/**
 * The resolved findings that a changed check reopens. It says nothing of any mark, since a check's
 * result is no part of what a reviewer read in a file. A host that can't read the checks on both
 * sides doesn't call it.
 *
 * @param resolved The ID of each finding that the reviewer resolved.
 */
export function reopenedFindings(
	resolved: Array<string>,
	before: Array<CheckRun>,
	now: Array<CheckRun>,
): Array<ReopenedFinding> {
	return [...new Set(before.map(({ name }) => name))].flatMap((name) => {
		const results = { before: resultsOf(before, name), now: resultsOf(now, name) };
		if (results.before.join() === results.now.join()) {
			return [];
		}
		const supported = new Set(
			before.flatMap((check) => (check.name === name ? check.evidenceIds : [])),
		);
		return resolved
			.filter((evidenceId) => supported.has(evidenceId))
			.map((evidenceId) => ({ evidenceId, check: name, ...results }));
	});
}
