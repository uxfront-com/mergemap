import type { ComparisonHistory, KnownComparison, ProviderCheck } from "@mergemap/api";
import type { Pattern } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { canMarkGroups, comparisonWords, inLatest, noneWords } from "./comparisons";
import type { Review } from "./provider";
import { madeUpReview } from "./test-support";

const commit = (digit: string): string => digit.repeat(40);
/** The comparison `cmp_<n>`, whose head is the digit `n` over and over. */
const had = (n: number, change: Partial<KnownComparison> = {}): KnownComparison =>
	({
		kind: "readable",
		comparisonId: `cmp_${n}`,
		base: commit("a"),
		head: commit(String(n)),
		...change,
	}) as KnownComparison;
const lost = { kind: "unreadable" } as const;
/** An old log's comparison, of which only its place in the history is left. */
const unknown = { ...lost, base: undefined, head: undefined };

const at = (
	comparisons: Array<KnownComparison>,
	history: Partial<ComparisonHistory> = {},
	change: Partial<Review> = {},
): Review => ({
	...madeUpReview(),
	...change,
	history: {
		comparisons,
		opened: { comparisonId: comparisons.at(-1)?.comparisonId ?? "" },
		...history,
	},
});
const linksOf = (review: Review) =>
	comparisonWords(review)?.links.map(({ label, change }) => [label, change]);
const notesOf = (review: Review) => comparisonWords(review)?.notes;

const readOnly = "This comparison is read-only. Work goes on the latest one.";
const first = "This is the review's first comparison.";
const neverReviewed =
	"You haven't reviewed an earlier comparison, so there's nothing to compare with.";
const reviewedLatest = "Your review is on the latest commit.";
const toPrevious = ["Previous comparison", { comparisonId: "cmp_1" }];
const toLatest = ["Latest comparison", { comparisonId: "cmp_2" }];
const toSince = ["Changes since your review", { comparisonId: "cmp_2", since: "cmp_1" }];

test("a provider with no history has nothing to say", () => {
	expect(comparisonWords(madeUpReview())).toBeUndefined();
});

test.each<[string, Review, Array<string>, Array<unknown>]>([
	["no earlier comparison", at([had(1)]), [first], []],
	["no earlier comparison, and a review on it", at([had(1)], { reviewedId: "cmp_1" }), [first], []],
	["no earlier review by this user", at([had(1), had(2)]), [neverReviewed], [toPrevious]],
	[
		"an earlier comparison that can't be read",
		at([had(1, lost), had(2)]),
		["The earlier comparison 1111111 can't be read any more.", neverReviewed],
		[],
	],
	[
		"an earlier comparison of which no head is known",
		at([had(1, unknown), had(2)], { reviewedId: "cmp_1" }),
		["An earlier comparison can't be read any more."],
		[],
	],
	[
		"a reviewed comparison before the previous one, of which no head is known",
		at([had(0, unknown), had(1), had(2)], { reviewedId: "cmp_0" }),
		["The comparison you reviewed can't be read any more."],
		[toPrevious],
	],
	[
		"a review on the latest comparison",
		at([had(1), had(2)], { reviewedId: "cmp_2" }),
		[reviewedLatest],
		[toPrevious],
	],
	[
		"a review on the latest head, when only the base moved since",
		at([had(1), had(2, { head: commit("1") })], { reviewedId: "cmp_1" }),
		[reviewedLatest],
		[toPrevious],
	],
])("C3 on the latest: %s", (_, review, notes, links) => {
	expect(comparisonWords(review)?.title).toBe("Latest comparison");
	expect(notesOf(review)).toEqual(notes);
	expect(linksOf(review)).toEqual(links);
});

const newerHead = "e".repeat(40);
const isNowOn = (head: string) =>
	`The pull request is now on eeeeeee. This review is of ${head}. Run mergemap on eeeeeee to review it.`;

test("C17 with a newer head, the latest comparison names both commits first, and no review is on the latest", () => {
	const reviewed = [
		at([had(1), had(2)], { reviewedId: "cmp_2" }, { newerHead }),
		// Only the base moved since, so the review is on the same head.
		at([had(1, { head: commit("2") }), had(2)], { reviewedId: "cmp_1" }, { newerHead }),
	];
	for (const review of reviewed) {
		expect(notesOf(review)).toEqual([isNowOn("2222222")]);
		expect(linksOf(review)).toEqual([toPrevious]);
	}
	expect(notesOf(at([had(1)], {}, { newerHead }))).toEqual([isNowOn("1111111"), first]);
});

test("C17 with a newer head, an earlier comparison and the changes since one name the latest one's commit", () => {
	const comparisons = [had(1), had(2)];
	const earlierOne = at(comparisons, { opened: { comparisonId: "cmp_1" } }, { newerHead });
	expect(notesOf(earlierOne)).toEqual([isNowOn("2222222"), readOnly, first]);
	const opened = { comparisonId: "cmp_2", since: "cmp_1" };
	const since = at(comparisons, { opened, reviewedId: "cmp_1" }, { newerHead });
	expect(notesOf(since)?.slice(0, 2)).toEqual([isNowOn("2222222"), readOnly]);
});

test("C17 with a newer head, a latest comparison of which no head is known names only the newer one", () => {
	expect(notesOf(at([had(1), had(2, unknown)], {}, { newerHead }))?.[0]).toBe(
		"The pull request is now on eeeeeee. Run mergemap on eeeeeee to review it.",
	);
});

test("the changes since a review go by its head, also when the comparison can't be read", () => {
	const review = at([had(1, lost), had(2)], { reviewedId: "cmp_1" });
	expect(linksOf(review)).toEqual([toSince]);
	expect(notesOf(review)).toEqual(["The earlier comparison 1111111 can't be read any more."]);
});

test("an earlier comparison leads to the one before it, to the changes and to the latest", () => {
	const opened = { comparisonId: "cmp_1" };
	const review = at([had(0), had(1), had(2)], { opened, reviewedId: "cmp_1" });
	expect(comparisonWords(review)).toMatchObject({ title: "Earlier comparison", notes: [readOnly] });
	expect(linksOf(review)).toEqual([
		toLatest,
		["Previous comparison", { comparisonId: "cmp_0" }],
		toSince,
	]);
	expect(notesOf(at([had(1), had(2)], { opened }))).toEqual([readOnly, first]);
	// Who has no review yet is told so on the latest, where a review can start.
	const between = { opened: { comparisonId: "cmp_2" } };
	expect(notesOf(at([had(1), had(2), had(3)], between))).toEqual([readOnly]);
	// The one before is named and never skipped, so the one before that gets no link.
	const gone = at([had(0), had(1, lost), had(2), had(3)], { opened: { comparisonId: "cmp_2" } });
	expect(notesOf(gone)).toContain("The earlier comparison 1111111 can't be read any more.");
	expect(linksOf(gone)).toEqual([["Latest comparison", { comparisonId: "cmp_3" }]]);
});

test("the changes since a comparison say whose they are, and what is peculiar to them", () => {
	const since = { opened: { comparisonId: "cmp_2", since: "cmp_1" }, reviewedId: "cmp_1" };
	const { manifest } = madeUpReview();
	const files = manifest.files.filter(({ ownerIds }) => ownerIds.length > 0);
	const owned = { manifest: { ...manifest, files } };

	const own = at([had(1), had(2)], since, owned);
	expect(comparisonWords(own)).toMatchObject({
		title: "Changes since your review",
		notes: [readOnly],
	});
	expect(linksOf(own)).toEqual([toLatest, toPrevious]);
	expect(comparisonWords(at([had(1), had(2)], { opened: since.opened }, owned))?.title).toBe(
		"Changes since an earlier comparison",
	);

	expect(notesOf(at([had(1), had(2, { base: commit("b") })], since, owned))).toEqual([
		readOnly,
		"The target changed between these commits, so some edits may come from the target branch.",
	]);
	// A base that isn't known is no base that moved.
	expect(notesOf(at([had(1, { ...lost, base: undefined }), had(2)], since, owned))).not.toContain(
		"The target changed between these commits, so some edits may come from the target branch.",
	);
	expect(notesOf(at([had(1), had(2)], since))).toContain(
		"Some owners aren't known here. Their files are under No owner.",
	);
	const none = { manifest: { ...manifest, files: [] } };
	expect(notesOf(at([had(1), had(2)], since, none))).toContain("Both commits hold the same files.");
});

test("C5 a file leads to the same one in the latest comparison, or says why it can't", () => {
	const review = at(
		[had(1), had(2)],
		{ opened: { comparisonId: "cmp_1" }, inLatest: { file_a: "file_other_id" } },
		{ withheld: new Set(["file_free"]) },
	);
	expect(inLatest(review, "file_a")).toEqual({
		change: { comparisonId: "cmp_2", fileId: "file_other_id" },
	});
	expect(inLatest(review, "file_shared")).toEqual({
		note: "The latest comparison lists no file under this path.",
	});
	expect(inLatest(review, "file_free")).toEqual({
		note: "This file can't be followed to the latest comparison, because its name is restricted.",
	});
});

const groupOf = (...fileIds: Array<string>): Pattern => ({
	id: "pattern_1",
	ruleId: "replace-text",
	ruleVersion: "1",
	comparisonId: "cmp_1",
	manifestDigest: `sha256:${"6".repeat(64)}`,
	candidates: fileIds,
	matches: fileIds.map((fileId) => ({ fileId, occurrences: 1 })),
	exceptions: [],
});
const totals = { files: 3, added: 1, removed: 1 };
const incomplete: ProviderCheck = { kind: "incomplete", ...totals, missing: 1 };
const earlier = { opened: { comparisonId: "cmp_1" } };
const changes = { opened: { comparisonId: "cmp_2", since: "cmp_1" } };
test.each<[string, boolean, Review]>([
	["the latest", true, at([had(1), had(2)])],
	["a provider with no history", true, madeUpReview()],
	["a complete latest", true, at([had(1)], {}, { providerCheck: { kind: "complete", ...totals } })],
	["an incomplete latest", false, at([had(1)], {}, { providerCheck: incomplete })],
	["the previous one", false, at([had(1), had(2)], earlier)],
	["the changes since a review", false, at([had(1), had(2)], changes)],
])("C11 whether a group can be marked at once on %s: %s", (_, isAllowed, review) => {
	const isPossible = (marksGroups: boolean) =>
		canMarkGroups(review, groupOf("file_a"), { marksGroups }).isPossible;
	expect(isPossible(true)).toBe(isAllowed);
	expect(isPossible(false)).toBe(false);
});

test("C3 nothing reads as if it was looked for and not found, where that isn't known", () => {
	const unknownGroups =
		"Repeated changes aren't known in this comparison. Look for them in the latest one.";
	expect(noneWords(at([had(1), had(2)], changes))).toEqual({
		findings: "Findings belong to the latest comparison.",
		behavior: "Descriptions are compared in the latest comparison, and not here.",
		patterns: unknownGroups,
	});
	// An earlier one has its own findings and descriptions, and a host may not keep its groups.
	expect(noneWords(at([had(1), had(2)], earlier))).toEqual({
		findings: "No findings",
		behavior: "No description change",
		patterns: unknownGroups,
	});
});

test("group: C16 a group that can't be marked says why, and one that may lack files says so", () => {
	const marking = (about: Partial<Review>, marksGroups = true, fileId = "file_a") =>
		canMarkGroups({ ...at([had(1)], {}, about) }, groupOf(fileId), { marksGroups });
	const unchecked: ProviderCheck = { kind: "unchecked", reason: "too-large" };
	const reasons = [
		marking({ providerCheck: incomplete }),
		marking({}, false),
		marking({}, true, "file_gone"),
		canMarkGroups(at([had(1), had(2)], earlier), groupOf("file_a"), { marksGroups: true }),
	].map((answer) => (answer.isPossible ? undefined : answer.reason));
	expect(reasons).toEqual([
		"This group can't be marked at once, since this review lacks files that GitHub lists.",
		"This group can't be marked at once yet. Mark each file in its diff.",
		"This group can't be marked at once, since the change of 1 file isn't complete.",
		"This group can't be marked here, since this comparison is read-only.",
	]);
	expect(marking({})).toEqual({ isPossible: true });
	expect(marking({ providerCheck: unchecked })).toEqual({
		isPossible: true,
		note: "This review's files weren't compared with GitHub's list, so the group may lack some.",
	});
});

test.each([
	["complete", "No change repeats across files in this review."],
	["too-large", "This change is too large to look for repeated edits."],
	["out-of-time", "Looking for repeated edits took too long, so none are listed."],
	["failed", "Repeated edits couldn't be looked for."],
	[undefined, "This review doesn't say whether repeated edits were looked for."],
] as const)(
	"group: C14 with no group, a search that ended as %s reads so",
	(patternSearch, words) => {
		const review = at([had(1), had(2)]);
		const manifest = { ...review.manifest, patternSearch };
		expect(noneWords({ ...review, manifest }).patterns).toBe(words);
	},
);
