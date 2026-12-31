import type { CheckRun, Evidence } from "@mergemap/contracts";

import type { Notes } from "./provider";

/** How much of a revision's ID is enough to tell it by. */
const SHORT_REVISION = 7;
export const shortRevision = (id: string): string => id.slice(0, SHORT_REVISION);

export const kindWords: Record<Evidence["kind"], string> = {
	check: "Check",
	rule: "Rule",
	hypothesis: "Hypothesis",
};

export const resultWords: Record<CheckRun["result"], string> = {
	pending: "Pending",
	passed: "Passed",
	failed: "Failed",
	warning: "Warning",
	cancelled: "Cancelled",
	skipped: "Skipped",
};

export const decisionWords: Record<NonNullable<Notes["decision"]>["kind"], string> = {
	approve: "Approved",
	comment: "Commented",
	"request-changes": "Changes requested",
};

/** A count and what it counts, like `1 file` or `18 files`. */
export const counted = (count: number, one: string, many = `${one}s`): string =>
	`${count} ${count === 1 ? one : many}`;

/** The status of some findings, like `1 open finding`, or nothing with none. */
export function findingsText(open: number, resolved: number): string | undefined {
	if (open === 0) {
		return resolved === 0 ? undefined : counted(resolved, "resolved finding");
	}
	return [counted(open, "open finding"), resolved > 0 && `${resolved} resolved`]
		.filter(Boolean)
		.join(", ");
}

const date = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
const time = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
export const dateText = (at: string): string => date.format(new Date(at));
export const timeText = (at: string): string => time.format(new Date(at));

const SECONDS_IN_MINUTE = 60;
/** When to try again, after the seconds that a service asked to wait, if it did. */
export function waitText(seconds: number | undefined): string {
	if (seconds === undefined) {
		return "Wait a moment, then try again.";
	}
	const time =
		seconds <= SECONDS_IN_MINUTE
			? counted(seconds, "second")
			: counted(Math.ceil(seconds / SECONDS_IN_MINUTE), "minute");
	return `Wait ${time}, then try again.`;
}
