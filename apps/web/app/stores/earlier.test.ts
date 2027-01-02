import { files, madeUpReview, pushedOn } from "@mergemap/api/made-up-review";
import type { EarlierWork } from "@mergemap/review";
import { createPinia } from "pinia";
import { expect, test, vi } from "vitest";
import { createApp } from "vue";

import { liveReviews } from "../review/live-provider";
import { madeUpCommand } from "../review/live-support";
import type { ReviewProvider } from "../review/provider";
import { useEarlierStore } from "./earlier";
import { useFindingsStore } from "./findings";
import { reviewProviderKey, useReviewStore } from "./review";
import { useWorkStore } from "./work";

// The review is opened after a push. Before it, the reviewer marked `files.changed`, which the push
// changed, resolved the one finding and approved.

const digest = `sha256:${"5".repeat(64)}`;

async function pushed() {
	const made = await madeUpReview();
	const command = await madeUpCommand(made);
	const before = liveReviews(command.fetchAs("user_1"));
	const review = await before.open("rev_1");
	await before.work.mark(review, files.changed, digest);
	await before.work.setResolved(review, "ev_1", true);
	await before.work.decide(review, "approve", "");
	command.host.move("rev_1", await pushedOn(made));
	return command;
}

/** The stores of a page, on a provider whose `earlier` a test can replace. */
function pageOn(provider: ReviewProvider) {
	const pinia = createPinia();
	createApp({}).use(pinia).provide(reviewProviderKey, provider);
	return {
		reviews: useReviewStore(pinia),
		work: useWorkStore(pinia),
		findings: useFindingsStore(pinia),
		earlier: useEarlierStore(pinia),
	};
}
const reasonsOf = ({ reopened }: ReturnType<typeof useEarlierStore>) =>
	reopened.map(({ fileId, reason }) => [fileId, reason]);

test("earlier: a file leaves the list once it's marked, and stays off it after that's undone", async () => {
	const command = await pushed();
	const { reviews, work, earlier } = pageOn(liveReviews(command.fetchAs("user_1")));
	await reviews.open("rev_1");
	await vi.waitFor(() => expect(reasonsOf(earlier)).toEqual([[files.changed, "patch"]]));
	await vi.waitFor(() => expect(work.isRead).toBe(true));
	await work.toggleMark(files.changed);
	expect(earlier.reopened).toEqual([]);
	await work.toggleMark(files.changed);
	expect(work.marked.size).toBe(0);
	expect(earlier.reopened).toEqual([]);
});

test("earlier: what was resolved and decided before is asked for until it's done again", async () => {
	const command = await pushed();
	const provider = liveReviews(command.fetchAs("user_1"));
	const on = { comparisonId: "cmp_1" };
	const recheck = { evidenceId: "ev_1", check: "Build", before: ["failed" as const], now: [], on };
	const { reviews, work, findings, earlier } = pageOn({
		...provider,
		earlier: async (review) => {
			const given = await provider.earlier?.(review);
			return given && { ...given, rechecked: [recheck] };
		},
	});
	await reviews.open("rev_1");
	await vi.waitFor(() => expect(earlier.decision).toMatchObject({ kind: "approve" }));
	await vi.waitFor(() => expect(work.isRead).toBe(true));
	expect(earlier.resolvedOn("ev_1")).toMatchObject({ comparisonId: "cmp_1" });
	expect(earlier.resolvedOn("ev_none")).toBeUndefined();
	expect(earlier.recheckOf("ev_1")).toEqual(recheck);

	await work.decide("comment", "");
	expect(earlier.decision).toBeUndefined();
	await findings.setResolved("ev_1", true);
	expect(earlier.resolvedOn("ev_1")).toBeUndefined();
	expect(earlier.recheckOf("ev_1")).toBeUndefined();
	await findings.setResolved("ev_1", false);
	expect(earlier.resolvedOn("ev_1")).toBeUndefined();
});

test("earlier: only the latest comparison is asked about", async () => {
	const command = await pushed();
	const provider = liveReviews(command.fetchAs("user_1"));
	const asked = vi.fn(provider.earlier);
	const { reviews, earlier } = pageOn({ ...provider, earlier: asked });
	await reviews.open("rev_1", "cmp_1");
	await reviews.open("rev_1", "cmp_2", "cmp_1");
	expect(asked).not.toHaveBeenCalled();
	expect(earlier.isLoading).toBe(false);
	await reviews.open("rev_1");
	expect(asked).toHaveBeenCalledOnce();
});

test("earlier: a review with one comparison, or a provider that knows of none, asks nothing", async () => {
	const provider = liveReviews((await madeUpCommand(await madeUpReview())).fetchAs("user_1"));
	const asked = vi.fn(provider.earlier);
	await pageOn({ ...provider, earlier: asked }).reviews.open("rev_1");
	expect(asked).not.toHaveBeenCalled();

	const { earlier: _earlier, ...silent } = liveReviews((await pushed()).fetchAs("user_1"));
	const { reviews, earlier } = pageOn(silent);
	await reviews.open("rev_1");
	expect(earlier).toMatchObject({ isLoading: false, hasFailed: false, reopened: [] });
});

test("earlier: an answer about another comparison, or for a review that's closed, is dropped", async () => {
	const command = await pushed();
	const provider = liveReviews(command.fetchAs("user_1"));
	const answers: Array<(work: EarlierWork | undefined) => void> = [];
	const { reviews, earlier } = pageOn({
		...provider,
		earlier: () =>
			new Promise((resolve) => {
				answers.push(resolve);
			}),
	});
	const given = await provider.earlier?.(await provider.open("rev_1"));
	if (given === undefined) {
		throw new Error("The command answers with the earlier work.");
	}
	await reviews.open("rev_1");
	expect(earlier.isLoading).toBe(true);
	answers[0]?.({ ...given, comparisonId: "cmp_3" });
	await vi.waitFor(() => expect(earlier.isLoading).toBe(false));
	expect(earlier.reopened).toEqual([]);
	expect(earlier.hasFailed).toBe(false);

	const late = earlier.retry();
	await reviews.open("rev_1", "cmp_1");
	expect(earlier.isLoading).toBe(false);
	await reviews.open("rev_1");
	answers[2]?.(given);
	await vi.waitFor(() => expect(earlier.reopened).toHaveLength(1));
	// The review was opened again since this one was asked for.
	answers[1]?.({ ...given, reopened: [] });
	await late;
	expect(earlier.reopened).toHaveLength(1);
});

test("earlier: a failure says so, and another try reads it", async () => {
	const logged = vi.spyOn(console, "error").mockImplementation(() => {});
	const command = await pushed();
	const provider = liveReviews(command.fetchAs("user_1"));
	let isDown = true;
	const { reviews, earlier } = pageOn({
		...provider,
		earlier: async (review) => {
			if (isDown) {
				throw new Error("The network is down.");
			}
			return provider.earlier?.(review);
		},
	});
	await reviews.open("rev_1");
	await vi.waitFor(() => expect(earlier.hasFailed).toBe(true));
	expect(logged).toHaveBeenCalledOnce();
	expect(earlier.reopened).toEqual([]);
	isDown = false;
	await earlier.retry();
	expect(earlier.hasFailed).toBe(false);
	expect(reasonsOf(earlier)).toEqual([[files.changed, "patch"]]);
	logged.mockRestore();
});

test("earlier: a host that doesn't say leaves the page as it was", async () => {
	const command = await pushed();
	const forward = command.fetchAs("user_1");
	const provider = liveReviews(async (url, init) =>
		url.endsWith("/earlier")
			? Response.json({ code: "not_found", message: "Nothing was found here." }, { status: 404 })
			: forward(url, init),
	);
	const { reviews, earlier } = pageOn(provider);
	await reviews.open("rev_1");
	await vi.waitFor(() => expect(earlier.isLoading).toBe(false));
	expect(earlier).toMatchObject({
		hasFailed: false,
		reopened: [],
		comments: [],
		findings: [],
		hasWithheld: false,
		unread: [],
	});
	expect(earlier.decision).toBeUndefined();
});
