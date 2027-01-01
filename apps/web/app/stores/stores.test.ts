import { createPinia } from "pinia";
import { expect, test, vi } from "vitest";
import { createApp, ref, watch } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";

import { NotFoundError, NotSavedError } from "../review/provider";
import type { Review, ReviewProvider, SyncItem } from "../review/provider";
import { atComparison, inMemory, madeUpReview, memoryStorage } from "../review/test-support";
import { useFindingsStore } from "./findings";
import { reviewProviderKey, useReviewStore } from "./review";
import { useSelectionStore } from "./selection";
import { useWorkStore } from "./work";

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
	return {
		router,
		reviews: useReviewStore(pinia),
		selection: useSelectionStore(pinia),
		findings: useFindingsStore(pinia),
		/** Made once it's asked for, since it reads the work too. */
		workStore: () => useWorkStore(pinia),
	};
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
	expect(selection.selected?.scope).toBe("system");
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

/** The made-up review at one of its commits. */
const atCommit = (): Review => ({
	...madeUpReview("review", "cmp_commit"),
	full: madeUpReview().full,
});

test("an area leaves the file as it is, and a file takes the place of the area", async () => {
	const { router, reviews, selection } = await storesAt(
		"/reviews/review?anchor=ev_two",
		inMemory([madeUpReview()]),
	);
	await reviews.open("review");
	const query = () => router.currentRoute.value.query;
	await selection.select({ areaId: "sub_2" });
	expect(query()).toEqual({
		comparison: "cmp_1",
		area: "sub_2",
		file: "file_a",
		anchor: "ev_two",
	});
	await selection.select({ fileId: "file_a" });
	expect(query()).toEqual({ comparison: "cmp_1", file: "file_a", anchor: "ev_two" });
	await selection.select({ areaId: "sys_a", fileId: undefined });
	expect(query()).toMatchObject({ area: "sys_a" });
});

test("a link to another comparison drops what only this one has, and picks its view", async () => {
	const { reviews, selection } = await storesAt(
		"/reviews/review/commits?file=file_a&path=path_1&line=new-4",
		inMemory([madeUpReview(), atCommit()]),
	);
	await reviews.open("review");
	expect(selection.linkTo("review-changes", { comparisonId: "cmp_commit" })).toEqual({
		path: "/reviews/review/review-changes",
		query: { comparison: "cmp_commit", file: "file_a", view: "tree" },
	});
	expect(selection.linkTo("overview").query).toMatchObject({ path: "path_1", line: "new-4" });
	const line = { side: "old", number: 2 } as const;
	expect(selection.linkTo("review-changes", { comparisonId: "cmp_commit", line }).query).toEqual({
		comparison: "cmp_commit",
		file: "file_a",
		line: "old-2",
		view: "tree",
	});

	const commit = await storesAt(
		"/reviews/review/findings?comparison=cmp_commit&view=tree",
		inMemory([madeUpReview(), atCommit()]),
	);
	await commit.reviews.open("review", "cmp_commit");
	expect(commit.selection.linkTo("review-changes", { comparisonId: "cmp_1" }).query).toEqual({
		comparison: "cmp_1",
	});
});

test("C11: a finding has one status at every commit, and after a reload", async () => {
	const storage = memoryStorage();
	const provider = () => inMemory([madeUpReview(), atCommit()], storage);
	const { reviews, findings } = await storesAt("/reviews/review", provider());
	await reviews.open("review", "cmp_commit");
	await vi.waitFor(() => expect(findings.isRead).toBe(true));
	expect(findings.open.map(({ id }) => id)).toEqual(["ev_two", "both"]);

	await findings.setResolved("ev_two", true);
	await findings.setResolved("ev_two", true);
	expect([...findings.resolved]).toEqual(["ev_two"]);
	expect(findings.open.map(({ id }) => id)).toEqual(["both"]);
	expect([...storage.texts.keys()]).toEqual(["mergemap:1:notes:review:user_1:cmp_1"]);

	await reviews.open("review", "cmp_1");
	await vi.waitFor(() => expect(findings.isRead).toBe(true));
	expect([...findings.resolved]).toEqual(["ev_two"]);

	const later = await storesAt("/reviews/review", provider());
	await later.reviews.open("review");
	await vi.waitFor(() => expect([...later.findings.resolved]).toEqual(["ev_two"]));
	await later.findings.setResolved("ev_two", false);
	expect([...later.findings.resolved]).toEqual([]);
	expect(later.findings.open).toHaveLength(2);
});

test("a review's slow notes never replace those of the review opened after it", async () => {
	const provider = inMemory([madeUpReview("slow"), madeUpReview("later")]);
	const { work } = provider;
	const { promise: held, resolve: release } = Promise.withResolvers<void>();
	/** Holds what the first review asks for until it's released. */
	const slowly = async (reviewId: string): Promise<void> => {
		if (reviewId === "slow") {
			await held;
		}
	};
	const { reviews, findings } = await storesAt("/reviews/slow", {
		...provider,
		work: {
			...work,
			read: async (review, comparisonId) => {
				await slowly(review.id);
				return work.read(review, comparisonId);
			},
			setResolved: async (review, evidenceId, isResolved) => {
				await slowly(review.id);
				return work.setResolved(review, evidenceId, isResolved);
			},
		},
	});
	await reviews.open("slow");
	expect(findings.isRead).toBe(false);
	const saving = findings.setResolved("both", true);
	await reviews.open("later");
	await vi.waitFor(() => expect(findings.isRead).toBe(true));

	release();
	await saving;
	await new Promise((resolve) => {
		setTimeout(resolve);
	});
	expect(findings.isRead).toBe(true);
	expect([...findings.resolved]).toEqual([]);
});

test("a finding that wasn't saved stays as it was, and any other failure is thrown", async () => {
	const provider = inMemory([madeUpReview()]);
	const setResolved = vi.fn(provider.work.setResolved);
	const { reviews, findings } = await storesAt("/reviews/review", {
		...provider,
		work: { ...provider.work, setResolved },
	});
	await reviews.open("review");
	await vi.waitFor(() => expect(findings.isRead).toBe(true));

	setResolved.mockRejectedValueOnce(new NotSavedError("Not saved."));
	await findings.setResolved("ev_two", true);
	expect([...findings.resolved]).toEqual([]);

	setResolved.mockRejectedValueOnce(new Error("Broken."));
	await expect(findings.setResolved("ev_two", true)).rejects.toThrow("Broken.");
});

test("a finding's status is read again when what is sent changes", async () => {
	const provider = inMemory([madeUpReview()]);
	const items = ref<Array<SyncItem>>();
	const { reviews, findings } = await storesAt("/reviews/review", {
		...provider,
		sync: { items, signInNeeded: ref(false) },
	});
	const review = madeUpReview();
	await reviews.open("review");
	await vi.waitFor(() => expect(findings.isRead).toBe(true));
	await provider.work.setResolved(review, "ev_two", true);
	expect([...findings.resolved]).toEqual([]);

	items.value = [];
	await vi.waitFor(() => expect([...findings.resolved]).toEqual(["ev_two"]));
});

test("a slow read of a finding's status never undoes what was done after it began", async () => {
	const provider = inMemory([madeUpReview()]);
	const items = ref<Array<SyncItem>>();
	const read = vi.fn(provider.work.read);
	const { reviews, findings } = await storesAt("/reviews/review", {
		...provider,
		work: { ...provider.work, read },
		sync: { items, signInNeeded: ref(false) },
	});
	await reviews.open("review");
	await vi.waitFor(() => expect(findings.isRead).toBe(true));
	const before = await provider.work.read(madeUpReview(), "cmp_1");
	const slow = Promise.withResolvers<typeof before>();
	const calls = read.mock.calls.length;
	read.mockReturnValueOnce(slow.promise);
	/** Every status the page had, even for a moment. */
	const seen: Array<Array<string>> = [];
	watch(
		() => [...findings.resolved],
		(resolved) => void seen.push(resolved),
		{ flush: "sync" },
	);

	items.value = [];
	await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(calls + 1));
	await findings.setResolved("ev_two", true);
	slow.resolve(before);
	await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(calls + 2));
	expect(seen).not.toContainEqual([]);
	expect([...findings.resolved]).toEqual(["ev_two"]);
});

test("a status that can't be read again stays, and one of an earlier review is dropped", async () => {
	const provider = inMemory([madeUpReview(), madeUpReview("later")]);
	const items = ref<Array<SyncItem>>();
	const read = vi.fn(provider.work.read);
	const { reviews, findings } = await storesAt("/reviews/review", {
		...provider,
		work: { ...provider.work, read },
		sync: { items, signInNeeded: ref(false) },
	});
	await reviews.open("review");
	await vi.waitFor(() => expect(findings.isRead).toBe(true));
	await findings.setResolved("ev_two", true);
	const calls = read.mock.calls.length;
	read.mockRejectedValueOnce(new Error("No connection."));
	items.value = [];
	await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(calls + 1));
	expect([...findings.resolved]).toEqual(["ev_two"]);

	const earlier = await provider.work.read(madeUpReview(), "cmp_1");
	const slow = Promise.withResolvers<typeof earlier>();
	read.mockReturnValueOnce(slow.promise);
	items.value = [];
	await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(calls + 2));
	await reviews.open("later");
	await vi.waitFor(() => expect(findings.isRead).toBe(true));
	slow.resolve(earlier);
	await new Promise((resolve) => {
		setTimeout(resolve);
	});
	expect(findings.isRead).toBe(true);
	expect([...findings.resolved]).toEqual([]);
});

/** Every comparison the made-up review had, and the changes since the one before the last. */
const everyComparison = () => [
	atComparison("cmp_2"),
	atComparison("cmp_1"),
	atComparison("cmp_0"),
	atComparison("cmp_2", "cmp_1"),
	atComparison("cmp_2", "cmp_0"),
];

/** The stores with everything selected that a comparison doesn't share with another. */
async function movingFrom(comparisonId: string, since?: string) {
	const place = { comparison: comparisonId, ...(since !== undefined && { since }) };
	const more = { area: "sub_1", file: "file_a", view: "patterns", path: "path_1" };
	const query = new URLSearchParams({ ...place, ...more });
	const stores = await storesAt(
		`/reviews/review/review-changes?${query}&line=new-4`,
		inMemory(everyComparison()),
	);
	await stores.reviews.open("review", comparisonId, since);
	expect(stores.selection.problems).toEqual([]);
	return {
		...stores,
		to: (change: Parameters<typeof stores.selection.linkTo>[1]) =>
			stores.selection.linkTo("review-changes", change).query,
	};
}

test("since: a move to an earlier comparison opens its plan, with no file and nothing else", async () => {
	for (const [from, since] of [["cmp_2"], ["cmp_0"], ["cmp_2", "cmp_1"]] as const) {
		const { to } = await movingFrom(from, since);
		expect(to({ comparisonId: "cmp_1" })).toEqual({ comparison: "cmp_1" });
	}
});

test("since: a move to the changes since a comparison opens the tree, with no file", async () => {
	for (const [from, since] of [["cmp_2"], ["cmp_1"], ["cmp_2", "cmp_0"]] as const) {
		const { to } = await movingFrom(from, since);
		const query = { comparison: "cmp_2", since: "cmp_1", view: "tree" };
		expect(to({ comparisonId: "cmp_2", since: "cmp_1" })).toEqual(query);
	}
	// It's a move though the comparison stays the same.
	const { to } = await movingFrom("cmp_2");
	expect(to({ since: "cmp_1" })).toEqual({ comparison: "cmp_2", since: "cmp_1", view: "tree" });
});

test("since: a move to the latest comparison opens its plan, with no file", async () => {
	for (const [from, since] of [["cmp_1"], ["cmp_2", "cmp_1"]] as const) {
		const { to } = await movingFrom(from, since);
		expect(to({ comparisonId: "cmp_2" })).toEqual({ comparison: "cmp_2" });
	}
	const { to } = await movingFrom("cmp_2", "cmp_1");
	expect(to({ since: undefined })).toEqual({ comparison: "cmp_2" });
});

test("since: a file's own link to the latest comparison opens its plan with that file", async () => {
	for (const [from, since] of [["cmp_1"], ["cmp_2", "cmp_1"]] as const) {
		const { to } = await movingFrom(from, since);
		const query = { comparison: "cmp_2", file: "file_latest" };
		expect(to({ comparisonId: "cmp_2", fileId: "file_latest" })).toEqual(query);
	}
});

/** A commit of the latest comparison, in a review that had others before it. */
const commitWithHistory = (): Review => ({
	...madeUpReview("review", "cmp_commit"),
	full: madeUpReview("review", "cmp_2").full,
	history: {
		comparisons: atComparison("cmp_2").history?.comparisons ?? [],
		opened: { comparisonId: "cmp_commit" },
	},
});

test("since: a move to a commit and back keeps the file, also on a review with a history", async () => {
	const { to } = await movingFrom("cmp_2");
	expect(to({ comparisonId: "cmp_commit" })).toEqual({
		comparison: "cmp_commit",
		area: "sub_1",
		file: "file_a",
		view: "tree",
	});
	const { reviews, selection } = await storesAt(
		"/reviews/review/review-changes?comparison=cmp_commit&file=file_a&view=tree",
		inMemory([commitWithHistory()]),
	);
	await reviews.open("review", "cmp_commit");
	expect(selection.linkTo("review-changes", { comparisonId: "cmp_2" }).query).toEqual({
		comparison: "cmp_2",
		file: "file_a",
	});
});

test("since: a selection inside the changes since a comparison stays in them, and resolves", async () => {
	const { router, reviews, selection } = await storesAt(
		"/reviews/review/review-changes?comparison=cmp_2&since=cmp_1&view=tree",
		inMemory(everyComparison()),
	);
	await reviews.open("review", "cmp_2");
	expect(selection.selected).toBeUndefined();
	await reviews.open("review", "cmp_2", "cmp_1");
	await selection.select({ fileId: "file_a" });
	expect(router.currentRoute.value.query).toEqual({
		comparison: "cmp_2",
		since: "cmp_1",
		file: "file_a",
		view: "tree",
	});
	expect(selection.selected?.file?.fileId).toBe("file_a");
	expect(selection.address.selection).toMatchObject({ comparisonId: "cmp_2", since: "cmp_1" });
	expect(selection.problems).toEqual([]);
});

test("since: a review is opened again when only what it's since changes", async () => {
	const provider = inMemory(everyComparison());
	const open = vi.fn(provider.open);
	const { reviews } = await storesAt("/reviews/review", { ...provider, open });
	await reviews.open("review", "cmp_2", "cmp_1");
	await reviews.open("review", "cmp_2", "cmp_1");
	expect(open).toHaveBeenCalledTimes(1);
	await reviews.open("review", "cmp_2");
	await reviews.open("review", "cmp_2");
	expect(open).toHaveBeenCalledTimes(2);
});

test.each([
	["cmp_1", undefined],
	["cmp_2", "cmp_1"],
])(
	"since: nothing is written on a read-only comparison, and the page says why: %s %s",
	async (comparisonId, since) => {
		const storage = memoryStorage();
		const provider = inMemory(everyComparison(), storage);
		const { reviews, findings, workStore } = await storesAt("/reviews/review", provider);
		const work = workStore();
		await reviews.open("review", comparisonId, since);
		await vi.waitFor(() => expect([work.isRead, findings.isRead]).toEqual([true, true]));
		const why = "This comparison is read-only, so this wasn't saved. Open the latest one to go on.";
		const place = {
			comparisonId,
			fileId: "file_a",
			blob: "b".repeat(40),
			state: "current",
			target: { kind: "file" },
		} as const;
		const comment = { id: "comment_1", anchor: place, body: "Why?", at: "2026-01-05T10:00:00Z" };
		const batch = { id: "p", ruleId: "r", ruleVersion: "1", comparisonId, manifestDigest: "d" };
		const pattern = { ...batch, candidates: [], matches: [], exceptions: [] };
		const preview = { pattern, reviewed: [], unreviewed: [] };
		expect(work.problem).toBeUndefined();

		for (const write of [
			() => work.mark("file_a"),
			() => work.toggleMark("file_a"),
			() => work.keepDraft(place, "Why?"),
			() => work.addComment(place, "Why?"),
			() => work.removeComment("comment_1"),
			() => work.restoreComment(comment),
			() => work.decide("approve", ""),
		]) {
			expect(await write()).toBe(false);
			expect([work.problem, work.saving]).toEqual([why, false]);
		}
		for (const write of [() => work.markGroup(preview), () => work.undoGroup("op_1")]) {
			expect(await write()).toBeUndefined();
			expect([work.problem, work.saving]).toEqual([why, false]);
		}
		await findings.setResolved("ev_two", true);
		expect([...findings.resolved]).toEqual([]);
		expect(storage.texts.size).toBe(0);

		await reviews.open("review", "cmp_2");
		await vi.waitFor(() => expect(work.isRead).toBe(true));
		expect(work.problem).toBeUndefined();
		expect(await work.mark("file_a")).toBe(true);
		expect(work.problem).toBeUndefined();
	},
);
