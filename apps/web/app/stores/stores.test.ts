import { createPinia } from "pinia";
import { expect, test } from "vitest";
import { createApp } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";

import { NotFoundError } from "../review/provider";
import type { Review, ReviewProvider } from "../review/provider";
import { inMemory, madeUpReview } from "../review/test-support";
import { reviewProviderKey, useReviewStore } from "./review";
import { useSelectionStore } from "./selection";

/** The app's stores at an address, on a provider, with no page. */
async function storesAt(address: string, provider: ReviewProvider) {
	const component = { render: () => null };
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: "/reviews/:review/:tab?", component }],
	});
	const pinia = createPinia();
	createApp(component).use(router).use(pinia).provide(reviewProviderKey, provider);
	await router.push(address);
	return { router, reviews: useReviewStore(pinia), selection: useSelectionStore(pinia) };
}

test("the stores run on an in-memory provider", async () => {
	const { router, reviews, selection } = await storesAt(
		"/reviews/review/findings?anchor=ev_two",
		inMemory([madeUpReview()]),
	);
	expect(reviews.state).toEqual({ status: "loading" });
	expect(selection.selected).toBeUndefined();

	await reviews.open("review");
	expect(selection.selected).toMatchObject({ file: { path: "a.ts" }, scope: "file" });
	expect(selection.address.selection.comparisonId).toBe("cmp_1");

	await selection.select({ scope: "system" });
	expect(router.currentRoute.value.fullPath).toBe(
		"/reviews/review/findings?comparison=cmp_1&file=file_a&scope=system&anchor=ev_two",
	);
	expect(selection.selected?.scopeNames).toEqual(["System A"]);
});

test("another file drops the anchor, unless the change gives one", async () => {
	const { reviews, selection } = await storesAt(
		"/reviews/review?anchor=ev_two",
		inMemory([madeUpReview()]),
	);
	await reviews.open("review");
	await selection.select({ fileId: "file_a", view: "tree" });
	expect(selection.selected?.anchor?.id).toBe("ev_two");
	await selection.select({ fileId: "file_shared", anchorId: "ev_two" });
	expect(selection.selected?.anchor?.target).toMatchObject({ startLine: 9 });
	await selection.select({ fileId: "file_free" });
	expect(selection.selected?.anchor).toBeUndefined();
	expect(selection.problems).toEqual([]);
});

test("a line drops the anchor, an anchor drops the line, and another file drops both", async () => {
	const { router, reviews, selection } = await storesAt(
		"/reviews/review?anchor=ev_two",
		inMemory([madeUpReview()]),
	);
	await reviews.open("review");
	const query = () => router.currentRoute.value.query;

	await selection.select({ line: { side: "new", number: 7 } });
	expect(selection.selected).toMatchObject({ file: { fileId: "file_a" }, line: { number: 7 } });
	expect(query()).toEqual({ comparison: "cmp_1", file: "file_a", line: "new-7" });

	await selection.select({ scope: "system" });
	expect(query()).toMatchObject({ line: "new-7" });

	await selection.select({ anchorId: "ev_two" });
	expect(selection.selected?.line).toBeUndefined();
	expect(query()).toEqual({
		comparison: "cmp_1",
		file: "file_a",
		scope: "system",
		anchor: "ev_two",
	});

	await selection.select({ line: { side: "new", number: 7 } });
	await selection.select({ fileId: "file_shared" });
	expect(query()).toEqual({ comparison: "cmp_1", file: "file_shared", scope: "system" });
	await selection.select({ fileId: "file_a", line: { side: "new", number: 2 } });
	expect(query()).toMatchObject({ file: "file_a", line: "new-2" });
	expect(selection.problems).toEqual([]);
});

test("a review that isn't the address's selects nothing", async () => {
	const { router, reviews, selection } = await storesAt(
		"/reviews/review?file=file_a",
		inMemory([madeUpReview()]),
	);
	await reviews.open("review");
	expect(selection.selected).toBeDefined();
	await router.push("/reviews/other?file=file_a");
	expect(selection.selected).toBeUndefined();
	await router.push("/reviews/review?file=file_a&comparison=cmp_2");
	expect(selection.selected).toBeUndefined();
});

/** A provider that answers when a test says so, and the calls it has had. */
function answering() {
	const calls: Array<{ answer(review: Review): void; fail(error: unknown): void }> = [];
	const provider: ReviewProvider = {
		...inMemory([]),
		open: () =>
			new Promise((resolve, reject) => {
				calls.push({ answer: resolve, fail: reject });
			}),
	};
	return { calls, provider };
}

test("a slow earlier review never replaces a later one", async () => {
	const { calls, provider } = answering();
	const { reviews } = await storesAt("/reviews/later", provider);
	const earlier = reviews.open("earlier");
	const later = reviews.open("later");
	calls[1]?.answer(madeUpReview("later"));
	await later;
	calls[0]?.fail(new Error("Too late."));
	await earlier;
	expect(reviews.state).toMatchObject({ status: "ready", review: { id: "later" } });
});

test("a review open at its comparison isn't opened again, and another comparison is", async () => {
	const { calls, provider } = answering();
	const { reviews } = await storesAt("/reviews/review", provider);
	const first = reviews.open("review");
	calls[0]?.answer(madeUpReview());
	await first;
	await reviews.open("review", "cmp_1");
	expect(calls).toHaveLength(1);

	const second = reviews.open("review", "cmp_2");
	expect(reviews.state.status).toBe("loading");
	calls[1]?.answer(madeUpReview("review", "cmp_2"));
	await second;
	// With no comparison, the review's current one may not be the one that's open.
	void reviews.open("review");
	expect(calls).toHaveLength(3);
});

test.each([
	["not-found", new NotFoundError("No such review."), "No such review."],
	["failed", new Error("The network is down."), "The network is down."],
	["failed", "a plain string", "a plain string"],
])("a provider's error leaves the review %s, with its message", async (status, error, message) => {
	const { calls, provider } = answering();
	const { reviews } = await storesAt("/reviews/review", provider);
	const opened = reviews.open("review");
	calls[0]?.fail(error);
	await opened;
	expect(reviews.state).toEqual({ status, message });
});

test("an app with no provider says so", async () => {
	const pinia = createPinia();
	createApp({ render: () => null }).use(pinia);
	expect(() => useReviewStore(pinia)).toThrow("The app has no review provider.");
});
