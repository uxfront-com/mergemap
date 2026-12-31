import type { CheckRun } from "@mergemap/contracts";

import type { Notes, Review } from "./provider";

/** One thing that happened in a review. */
export type ActivityEntry = { id: string; at: string } & (
	| { kind: "comment"; comment: Notes["comments"][number] }
	| { kind: "decision"; decision: NonNullable<Notes["decision"]> }
	| { kind: "check"; check: CheckRun }
);

/**
 * The comments and decisions of every comparison, and the checks that finished, newest first. Two
 * things at one time are in the order of their IDs. Checks that nobody could read add nothing.
 */
export function activityOf(
	notes: Array<Pick<Notes, "comments" | "decision">>,
	checks: Review["checks"],
): Array<ActivityEntry> {
	const entries = [
		...notes.flatMap(({ comments, decision }): Array<ActivityEntry> => [
			...comments.map((comment) => ({
				kind: "comment" as const,
				id: comment.id,
				at: comment.at,
				comment,
			})),
			...(decision === undefined
				? []
				: [
						{
							kind: "decision" as const,
							id: `decision ${decision.comparisonId}`,
							at: decision.at,
							decision,
						},
					]),
		]),
		...(checks ?? []).flatMap((check): Array<ActivityEntry> =>
			check.completedAt === null
				? []
				: [{ kind: "check", id: check.id, at: check.completedAt, check }],
		),
	];
	// The times may be written with another offset or precision, so they compare as instants.
	return entries.sort(
		(a, b) => Date.parse(b.at) - Date.parse(a.at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
	);
}
