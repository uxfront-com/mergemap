import type {
	EarlierComment,
	EarlierFile,
	EarlierFinding,
	EarlierWork,
	MadeOn,
	ReopenedFinding,
} from "@mergemap/review";

import type { Notes, Review } from "./provider";
import { counted, resultWords, shortRevision } from "./words";

// Every sentence about what a reviewer did before the review moved on.

/** The commit something was done on. An old log may not say which one it was. */
export const commitText = ({ head }: MadeOn): string =>
	head === undefined ? "an earlier commit" : shortRevision(head);

const reasonTexts: Record<Exclude<EarlierFile["reason"], "renamed">, string> = {
	patch: "Its change is different from the one you reviewed.",
	context: "Its code is the same, but the description or the rule you reviewed it with changed.",
	incomplete: "Part of its change isn't here, so it can't be compared with what you reviewed.",
	"not-listed": "The latest comparison lists no file under this path.",
	returned: "Its change is the one you reviewed, but your mark didn't follow it here.",
};

/** Why a file has to be read again. */
export const reasonText = ({ reason, path }: EarlierFile): string =>
	reason === "renamed"
		? `It has another name now. You reviewed it as ${path}.`
		: reasonTexts[reason];

/** The same above the file's diff, where nothing else says when it was reviewed. */
export const reopenedText = (file: EarlierFile): string =>
	`You reviewed this file on ${commitText(file.on)}. ${reasonText(file)}`;

export const withheldText = "Files with a withheld name can't be followed from an earlier commit.";

export const unreadText = (on: MadeOn): string =>
	`What you reviewed on ${commitText(on)} can't be read any more, so this page can't say which of its files changed.`;

/** Why a comment shows apart from the lines of its file, with its code or without. */
export const outdatedText = ({ code, comment, fileId }: EarlierComment): string => {
	if (comment.anchor.target.kind === "lines" && code === undefined) {
		return "The code it was written for can't be read any more.";
	}
	// The file may be there under another name, or under one that was withheld.
	return fileId === undefined
		? "Its file can't be found in the latest comparison."
		: "The latest comparison doesn't have this code at one clear place.";
};

/** What the closed list of earlier work says is in it, or nothing when it has nothing to say. */
export function summaryText({
	reopened,
	comments,
	hasWithheld,
	unread,
}: Pick<EarlierWork, "reopened" | "comments" | "hasWithheld" | "unread">): string | undefined {
	const listed = reopened.filter(({ fileId }) => fileId !== undefined).length;
	const gone = reopened.length - listed;
	const outdated = comments.filter(({ now }) => now === undefined).length;
	const parts = [
		...(listed > 0 ? [`${counted(listed, "file")} reopened`] : []),
		...(gone > 0 ? [`${counted(gone, "file")} not listed any more`] : []),
		...(outdated > 0 ? [counted(outdated, "outdated comment")] : []),
	];
	if (parts.length === 0) {
		return hasWithheld || unread.length > 0 ? "Some of your marks can't be followed" : undefined;
	}
	return parts.join(", ");
}

/** That a finding was resolved before, and isn't on this comparison. */
export const resolvedText = (on: MadeOn): string =>
	`You resolved this on ${commitText(on)}. Resolve it again if that still holds.`;

const resultsText = (results: ReopenedFinding["now"]): string =>
	results.map((result) => `“${resultWords[result]}”`).join(" and ");

/** What a check said when its finding was resolved, and what it says now. */
export const recheckedText = ({
	check,
	before,
	now,
	on,
}: ReopenedFinding & { on: MadeOn }): string =>
	[
		`The check “${check}” said ${resultsText(before)} on ${commitText(on)}.`,
		now.length === 0 ? "This check isn't there any more." : `It says ${resultsText(now)} now.`,
	].join(" ");

/** That the latest comparison lacks a finding, which doesn't say that it was fixed. */
export const foundText = ({ on }: EarlierFinding): string =>
	`Found on ${commitText(on)}. The latest comparison doesn't have it.`;

const decidedWords: Record<NonNullable<Notes["decision"]>["kind"], string> = {
	approve: "approved",
	comment: "commented on",
	"request-changes": "requested changes on",
};

/** The decision on an earlier commit, which says nothing of this one. */
export const decideAgainText = (
	{ kind, on }: NonNullable<EarlierWork["decision"]>,
	{ manifest }: Pick<Review, "manifest">,
): string =>
	`You ${decidedWords[kind]} ${commitText(on)}. Decide again on ${shortRevision(manifest.comparison.head)}.`;
