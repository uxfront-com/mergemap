import type { CheckRun, Coverage, Pattern, PullRequest } from "@mergemap/contracts";
import type { TerrainPoint } from "@mergemap/terrain";
import { createPinia } from "pinia";
import { expect, test, vi } from "vitest";
import { createSSRApp } from "vue";
import type { Component } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { renderToString } from "vue/server-renderer";

import { activityOf } from "../review/activity";
import { noFilter } from "../review/navigator";
import type { Filter } from "../review/navigator";
import type { Review } from "../review/provider";
import type { Selected } from "../review/selection";
import { inMemory, madeUpReview } from "../review/test-support";
import { reviewProviderKey } from "../stores/review";
import ActivityTab from "./ActivityTab.vue";
import ChecksTab from "./ChecksTab.vue";
import FindingsTab from "./FindingsTab.vue";
import OverviewTab from "./OverviewTab.vue";
import ReviewChanges from "./ReviewChanges.vue";
import type { FindingFilter } from "./tabs";

/** What Overview gives its map, which only a browser can draw. */
const onMap = vi.hoisted(() => ({
	markerOf: (_: TerrainPoint): string | undefined => "never given",
}));
vi.mock("./ImpactMap.vue", () => ({
	default: {
		props: ["markerOf"],
		setup: ({ markerOf }: typeof onMap) => {
			onMap.markerOf = markerOf;
			return () => null;
		},
	},
}));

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

/** What these tabs take besides the review. */
interface Choice {
	chosenId?: string;
	filter?: FindingFilter | Filter;
	selected?: Selected;
}

/** A tab's first HTML on a review, before the page is there to mount it. */
async function htmlOf(tab: Component, about: Partial<Review>, chosen: Choice = {}) {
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
	const chosen: Choice = { chosenId: "ev_two", filter: { kind: "", status: "" } };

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

const selected: Selected = { scope: "system", view: "tree" };

test("C10 a group's marker on Overview counts the findings on the tests the map hides", async () => {
	await htmlOf(OverviewTab, {}, { selected });
	const group = { kind: "group", id: "sub_1", position: { x: 0, y: 0, z: 0 } } as const;

	const marker = (fileIds: Array<string>, hiddenFileIds: Array<string>) =>
		onMap.markerOf({ ...group, fileIds, hiddenFileIds });
	expect(marker(["file_free"], ["file_shared"])).toBe("1 open finding");
	expect(marker(["file_shared"], [])).toBe("1 open finding");
	expect(marker(["file_free"], [])).toBeFalsy();
});

test("C17 Overview says why a project root wasn't analyzed whole", async () => {
	const available = { status: "available" } as const;
	const reason = "Its settings can't be read.";
	const record: Coverage = {
		scope: { kind: "root", path: "." },
		capabilities: {
			repository: available,
			syntax: available,
			semantics: { status: "partial", reason },
			framework: available,
			verification: available,
		},
	};
	const manifest = { ...madeUpReview().manifest, coverage: [record] };
	const html = await htmlOf(OverviewTab, { manifest }, { selected });

	expect(html).toContain("The repository's own root");
	expect(html).toContain(reason);
});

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
const counts = { files: 9, added: 1, removed: 1 };

test.each<[string, Partial<Review>, boolean]>([
	["with every file", { providerCheck: { kind: "complete", ...counts } }, true],
	[
		"that lacks some files",
		{ providerCheck: { kind: "incomplete", ...counts, missing: 6 } },
		false,
	],
])("C11 whether Review changes marks a group at once on a review %s", async (_, about, isOn) => {
	const html = await htmlOf(
		ReviewChanges,
		{ ...about, patterns: [pattern] },
		{ selected: { scope: "system", view: "patterns", pattern }, filter: noFilter() },
	);

	expect(html.includes("Review as a group: 2 files")).toBe(isOn);
});
