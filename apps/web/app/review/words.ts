import type {
	CheckRun,
	Evidence,
	LineForm,
	Pattern,
	PatternTransformation,
	ReviewPath,
} from "@mergemap/contracts";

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

const originWords: Record<ReviewPath["origin"], string> = {
	authored: "Authored",
	deterministic: "Automatic",
	model: "Suggested by a model",
};
/** Who made a route. One of a recorded sample is there to teach, whatever its own origin says. */
export const routeLabel = (
	{ id, origin }: Pick<ReviewPath, "id" | "origin">,
	teaching: ReadonlySet<string> | undefined,
): string => (teaching?.has(id) ? "Teaching route" : originWords[origin]);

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

/** What one line of a repeated edit looks like, with `…` for each part that varies. */
const lineOf = (line: LineForm): string =>
	line.map((part) => ("text" in part ? part.text : "…")).join("");
const quoted = (text: string): string => `“${text}”`;

/**
 * What a repeated edit does, like `Replace “oldClock” with “newClock”`. The lines it adds keep
 * their line breaks, so the whole text needs an element that shows them.
 */
export function editText(transformation: PatternTransformation): string {
	if (transformation.kind === "replace-text") {
		const { from, to } = transformation;
		return to === "" ? `Remove ${quoted(from)}` : `Replace ${quoted(from)} with ${quoted(to)}`;
	}
	const { after, lines } = transformation;
	const added = lines.map(lineOf);
	const isBlank = added.every((line) => line.trim() === "");
	const what = isBlank ? counted(added.length, "empty line") : quoted(added.join("\n"));
	const above = lineOf(after);
	return `Add ${what} after ${above.trim() === "" ? "an empty line" : quoted(above)}`;
}

/** What a group goes by: its edit, or its rule when the review doesn't have the edit. */
export const groupName = ({ transformation, ruleId }: Pattern): string =>
	transformation === undefined ? ruleId : editText(transformation);

/** How much of an edit a sentence can hold. The open group has the whole of it. */
const MAX_EDIT_IN_SENTENCE = 200;

/** What marking a group at once says of it: the edit first, then the rule that proved it. */
export function groupSentence({ transformation, ruleId, ruleVersion }: Pattern): string {
	const rule = `Each of these files changes only by the rule ${ruleId}, version ${ruleVersion}.`;
	if (transformation === undefined) {
		return rule;
	}
	const edit = [...editText(transformation)];
	const shown =
		edit.length > MAX_EDIT_IN_SENTENCE
			? `${edit.slice(0, MAX_EDIT_IN_SENTENCE).join("")}…`
			: `${edit.join("")}.`;
	return `${shown} ${rule}`;
}

/** What a route whose changed files are all marked leaves, which is never said to be nothing. */
export const finishedText = (outside: number): string =>
	[
		"Every changed file on this route is reviewed.",
		outside > 0 &&
			`${counted(outside, "changed file")} outside it ${outside === 1 ? "isn't" : "aren't"} reviewed.`,
	]
		.filter(Boolean)
		.join(" ");

/** Which step of a route is open, which counts from 0. */
export const stepText = (step: number, { stops }: ReviewPath): string =>
	`Step ${step + 1} of ${stops.length}`;
