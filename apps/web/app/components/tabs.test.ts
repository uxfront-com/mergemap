import type { CheckRun, PullRequest } from "@mergemap/contracts";
import { createPinia } from "pinia";
import { expect, test } from "vitest";
import { createSSRApp } from "vue";
import type { Component } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { renderToString } from "vue/server-renderer";

import { activityOf } from "../review/activity";
import type { Review } from "../review/provider";
import { inMemory, madeUpReview } from "../review/test-support";
import { reviewProviderKey } from "../stores/review";
import ActivityTab from "./ActivityTab.vue";
import ChecksTab from "./ChecksTab.vue";
import FindingsTab from "./FindingsTab.vue";
import type { FindingFilter } from "./tabs";

const pullRequest: PullRequest = {
	id: "pr_7",
	number: 7,
	title: "Retry three times",
	intent: "",
	author: "mira",
	openedAt: "2026-01-02T09:00:00Z",
	commitsUrl: "https://example.com/pull/7/commits",
};
const check: CheckRun = {
	id: "check_1",
	name: "Unit tests",
	result: "passed",
	revision: "3".repeat(40),
	output: "",
	completedAt: "2026-01-05T10:00:00Z",
	evidenceIds: ["ev_two"],
};

const noPullRequest =
	"This comparison has no pull request here, so Mergemap doesn't know its checks.";
const unread = "Mergemap can't read this pull request's checks yet.";
const noneRan = "No check has run on this review.";

/** What Findings takes besides the review. */
interface FindingChoice {
	chosenId?: string;
	filter?: FindingFilter;
}

/** A tab's first HTML on a review, before the page is there to mount it. */
async function htmlOf(tab: Component, about: Partial<Review>, chosen: FindingChoice = {}) {
	const review = { ...madeUpReview(), ...about };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: "/reviews/:review/:tab?", component: tab }],
	});
	await router.push("/reviews/review");
	const html = await renderToString(
		createSSRApp(tab, { review, ...chosen })
			.use(createPinia())
			.use(router)
			.provide(reviewProviderKey, inMemory([review])),
	);
	return html.replaceAll("&#39;", "'");
}

test.each([
	["no pull request, and checks nobody could read", { checks: null }, noPullRequest],
	["no pull request, and no check", { checks: [] }, noPullRequest],
	["checks nobody could read", { pullRequest, checks: null }, unread],
	["no check", { pullRequest, checks: [] }, noneRan],
])("C17 the Checks tab says what is known of a review with %s", async (_, about, said) => {
	const html = await htmlOf(ChecksTab, about);

	expect([noPullRequest, unread, noneRan].filter((text) => html.includes(text))).toEqual([said]);
});

test("C17 the Checks tab lists the checks that ran", async () => {
	const html = await htmlOf(ChecksTab, { pullRequest, checks: [check] });

	expect(html).toContain("Unit tests");
	expect(html).toContain("1 passed");
});

test("C17 Findings opens with checks nobody could read, and names none", async () => {
	const chosen: FindingChoice = { chosenId: "ev_two", filter: { kind: "", status: "" } };

	expect(await htmlOf(FindingsTab, { checks: [check] }, chosen)).toContain("Unit tests");
	const html = await htmlOf(FindingsTab, { checks: null }, chosen);
	expect(html).toContain("Resolve finding");
	expect(html).not.toContain("<dt>From</dt>");
});

test("C17 Activity opens with checks nobody could read, and lists what else happened", async () => {
	expect(await htmlOf(ActivityTab, { checks: null })).toContain("Opening the activity…");
	const decision = {
		kind: "approve",
		body: "",
		comparisonId: "cmp_1",
		head: "3".repeat(40),
		at: "2026-01-05T12:00:00Z",
	} as const;
	const notes = [{ comments: [], decision }];
	expect(activityOf(notes, [check]).map(({ kind }) => kind)).toEqual(["decision", "check"]);
	expect(activityOf(notes, null).map(({ kind }) => kind)).toEqual(["decision"]);
	expect(activityOf([], null)).toEqual([]);
});
