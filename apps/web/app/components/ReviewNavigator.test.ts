import type { Pattern, ReviewMark } from "@mergemap/contracts";
import { createPinia } from "pinia";
import { expect, test } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";

import { noFilter } from "../review/navigator";
import type { Review } from "../review/provider";
import { atComparison, inMemory, madeUpReview } from "../review/test-support";
import { reviewProviderKey } from "../stores/review";
import ReviewNavigator from "./ReviewNavigator.vue";

const pattern: Pattern = {
	id: "pattern_1",
	ruleId: "replace-text",
	ruleVersion: "1",
	comparisonId: "cmp_1",
	manifestDigest: `sha256:${"6".repeat(64)}`,
	transformation: { kind: "replace-text", from: "oldClock", to: "newClock" },
	candidates: ["file_a", "file_shared"],
	matches: ["file_a", "file_shared"].map((fileId) => ({ fileId, occurrences: 1 })),
	exceptions: [],
};
const event = { operationId: "op_1", actorId: "user_1", at: "2026-01-05T10:00:00Z" };
/** What the API saves when the group is marked in another way than by this page. */
const batchMark: ReviewMark = {
	reviewId: "review",
	reviewerId: "user_1",
	comparisonId: "cmp_1",
	fileId: "file_a",
	patchDigest: `sha256:${"7".repeat(64)}`,
	contextDigest: pattern.manifestDigest,
	operationId: "op_1",
	batchId: "op_1",
	history: [{ ...event, kind: "marked", batchId: "op_1" }],
};

const notYet = "This group can't be marked at once yet. Mark each file in its diff.";

/** The open group, where one of its two files was marked by a batch. */
function groupHtml(marksGroups: boolean, given = pattern): Promise<string> {
	const review = { ...madeUpReview(), patterns: [given] };
	return renderToString(
		createSSRApp(ReviewNavigator, {
			review,
			selected: { view: "patterns", pattern: given },
			marks: [batchMark],
			marked: new Set(["file_a"]),
			marksGroups,
			names: new Map(),
			filter: noFilter(),
		})
			.use(createPinia())
			.provide(reviewProviderKey, inMemory([review])),
	);
}
const textOf = (html: string): string =>
	html
		.replaceAll(/<[^>]*>/g, " ")
		.replaceAll("&#39;", "'")
		.replaceAll(/\s+/g, " ");

test("a group that can be marked at once offers that, and to undo it", async () => {
	const text = textOf(await groupHtml(true));
	expect(text).toContain("Review as a group: 1 file");
	expect(text).toContain("Undo 1 mark");
	expect(text).not.toContain(notYet);
});

test("a group that can't be marked at once yet offers neither, and says why", async () => {
	const text = textOf(await groupHtml(false));
	expect(text).toContain(notYet);
	expect(text).not.toContain("Review as a group");
	expect(text).not.toContain("Undo");
});

const nameIn = (html: string) => /class="nav-group-name">([^<]*)</.exec(html)?.[1];

test("a group goes by its edit, or by its rule when the review doesn't have the edit", async () => {
	const edit = "Replace “oldClock” with “newClock”";
	const html = await groupHtml(true);
	expect(nameIn(html)).toBe(edit);
	expect(textOf(html).split(edit)).toHaveLength(3);

	const { transformation: _, ...withheld } = pattern;
	const without = await groupHtml(true, withheld);
	expect(nameIn(without)).toBe("Replaced text, group 1");
	expect(textOf(without)).not.toContain("Replace “");
});

/** Plan, on a comparison with no route and no file to list in its place. */
function planHtml(review: Review): Promise<string> {
	const given = { ...review, paths: [], manifest: { ...review.manifest, files: [] } };
	return renderToString(
		createSSRApp(ReviewNavigator, {
			review: given,
			selected: { view: "plan" },
			marks: [],
			marked: new Set(),
			marksGroups: true,
			names: new Map(),
			filter: noFilter(),
		})
			.use(createPinia())
			.provide(reviewProviderKey, inMemory([given])),
	);
}

test("earlier: C10 Plan says that a review has no route only on its latest comparison", async () => {
	const ofReview = "This review has no route.";
	const ofComparison = "No route is known in this comparison.";
	for (const readOnly of [atComparison("cmp_2", "cmp_0"), atComparison("cmp_1")]) {
		const text = textOf(await planHtml(readOnly));
		expect(text).toContain(ofComparison);
		expect(text).not.toContain(ofReview);
	}
	const latest = textOf(await planHtml(atComparison("cmp_2")));
	expect(latest).toContain(ofReview);
	expect(latest).not.toContain(ofComparison);
});
