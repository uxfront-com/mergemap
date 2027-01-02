import type { EarlierComment, EarlierFile, EarlierWork } from "@mergemap/review";
import { standIns } from "@mergemap/review";
import { expect, test } from "vitest";

import {
	commitText,
	decideAgainText,
	outdatedText,
	reasonText,
	recheckedText,
	summaryText,
} from "./earlier";
import { anchorAt, madeUpReview } from "./test-support";
import { earlierWithWords } from "./withheld";

const on = { comparisonId: "cmp_1", head: "a".repeat(40) };
const file: EarlierFile = { path: "src/a.ts", fileId: "file_a", reason: "patch", on };
const made = { actorId: "user_1", at: "2026-01-05T10:00:00Z" };
const comment: EarlierComment = {
	comment: { ...made, id: "c_1", anchor: anchorAt("file_a", 4), body: "Why?" },
	on,
};
const nothing: Pick<EarlierWork, "reopened" | "comments" | "hasWithheld" | "unread"> = {
	reopened: [],
	comments: [],
	hasWithheld: false,
	unread: [],
};

test("earlier: a commit that an old log doesn't name isn't made up", () => {
	expect(commitText(on)).toBe("aaaaaaa");
	expect(commitText({ comparisonId: "cmp_1" })).toBe("an earlier commit");
});

test("earlier: a renamed file says the name it was reviewed under", () => {
	expect(reasonText({ ...file, reason: "renamed" })).toBe(
		"It has another name now. You reviewed it as src/a.ts.",
	);
});

test("earlier: the summary counts what there is, and says nothing of what there isn't", () => {
	expect(summaryText(nothing)).toBeUndefined();
	expect(summaryText({ ...nothing, comments: [{ ...comment, now: anchorAt("file_a", 9) }] })).toBe(
		undefined,
	);
	const { fileId: _, ...gone } = file;
	expect(
		summaryText({
			...nothing,
			reopened: [file, { ...file, fileId: "file_b" }, { ...gone, reason: "not-listed" }],
			comments: [comment],
		}),
	).toBe("2 files reopened, 1 file not listed any more, 1 outdated comment");
	const unknown = "Some of your marks can't be followed";
	expect(summaryText({ ...nothing, hasWithheld: true })).toBe(unknown);
	expect(summaryText({ ...nothing, unread: [on] })).toBe(unknown);
});

test("earlier: an outdated comment says whether its code could be read, and its file found", () => {
	expect(outdatedText(comment)).toBe("The code it was written for can't be read any more.");
	const code = { firstLine: 4, lines: ["x\n"] };
	expect(outdatedText({ ...comment, fileId: "file_a", code })).toBe(
		"The latest comparison doesn't have this code at one clear place.",
	);
	const onFile = { ...comment.comment, anchor: anchorAt("file_a") };
	const noFile = "Its file can't be found in the latest comparison.";
	expect(outdatedText({ ...comment, code })).toBe(noFile);
	expect(outdatedText({ ...comment, comment: onFile })).toBe(noFile);
});

test("earlier: a changed check says its result before and now, or that it isn't there", () => {
	const finding = { evidenceId: "ev_1", check: "Build", before: ["failed" as const], on };
	expect(recheckedText({ ...finding, now: ["passed"] })).toBe(
		"The check “Build” said “Failed” on aaaaaaa. It says “Passed” now.",
	);
	expect(recheckedText({ ...finding, now: [] })).toBe(
		"The check “Build” said “Failed” on aaaaaaa. This check isn't there any more.",
	);
});

test.each([
	["approve", "You approved aaaaaaa. Decide again on 3333333."],
	["comment", "You commented on aaaaaaa. Decide again on 3333333."],
	["request-changes", "You requested changes on aaaaaaa. Decide again on 3333333."],
] as const)("earlier: a decision to %s is asked for again", (kind, text) => {
	const decision = {
		kind,
		body: "",
		...made,
		comparisonId: "cmp_1",
		head: on.head,
		on,
	};
	expect(decideAgainText(decision, madeUpReview())).toBe(text);
});

test("earlier: a withheld name reads the same in a comment and in a finding's files", () => {
	const { manifest, evidence } = madeUpReview();
	const withheld = standIns.file(2);
	const files = manifest.files.map((changed) => ({ ...changed, newPath: withheld }));
	const unchangedFiles = manifest.unchangedFiles.map((same) => ({ ...same, path: withheld }));
	const work = earlierWithWords({
		...nothing,
		comparisonId: "cmp_2",
		comments: [{ ...comment, path: withheld }, comment],
		findings: evidence.map((found) => ({
			evidence: found,
			on,
			isResolved: false,
			files: { files, unchangedFiles },
		})),
		resolved: [],
		rechecked: [],
	});
	expect(work.comments.map(({ path }) => path)).toEqual(["Restricted file 2", undefined]);
	expect(work.findings[0]?.files.files[0]?.newPath).toBe("Restricted file 2");
	expect(work.findings[0]?.files.unchangedFiles[0]?.path).toBe("Restricted file 2");
});
