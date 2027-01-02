import type { ReviewAnswer } from "@mergemap/api";
import type { Fetch } from "@mergemap/api/client";
import { blobs, files, madeUpReview, movedOn, pushedOn } from "@mergemap/api/made-up-review";
import type { Anchor, ReviewEventRequest } from "@mergemap/contracts";
import { isActive } from "@mergemap/review";
import { createPinia } from "pinia";
import { expect, test, vi } from "vitest";
import { createApp, watch } from "vue";

import { useFindingsStore } from "../stores/findings";
import { reviewProviderKey, useReviewStore } from "../stores/review";
import { useSyncStore } from "../stores/sync";
import { useWorkStore } from "../stores/work";
import { madeUpGroup, withGroups } from "./group-test-support";
import { liveReviews } from "./live-provider";
import { madeUpCommand } from "./live-support";
import type { LocalSync } from "./local-routes";
import type { Watched } from "./local-sync";
import { NotFoundError, NotSavedError, NoTextError, OtherRevisionError } from "./provider";
import type { ReviewProvider } from "./provider";

const stopped = "Mergemap has stopped, so this wasn't saved. Run mergemap again.";
const movedText = "This wasn't saved, since the review has moved on.";
const noSession = "This page has no session. Run mergemap again and open its link.";
const digest = `sha256:${"5".repeat(64)}`;
const line = { side: "new", number: 2 } as const;

type Command = Awaited<ReturnType<typeof madeUpCommand>>;

/** A page on the command, whose requests a test can stop. */
async function pageOn(command: Command) {
	const forward = command.fetchAs("user_1");
	/** `down` never reaches the command, and `lost` does, with an answer that never comes back. */
	let network: "up" | "down" | "lost" = "up";
	const fetch: Fetch = async (url, init) => {
		if (network !== "down") {
			const answer = await forward(url, init);
			if (network === "up") {
				return answer;
			}
		}
		throw new TypeError("Failed to fetch");
	};
	const provider = liveReviews(fetch);
	const review = await provider.open("rev_1");
	return {
		provider,
		review,
		work: provider.work,
		set: (state: typeof network) => (network = state),
	};
}
const eventsOf = ({ received }: Command) =>
	received
		.filter(({ method, path }) => method === "POST" && path.endsWith("/events"))
		.map(({ body }) => body as ReviewEventRequest);
const saved = async (command: Command) =>
	(await command.host.review({ id: "user_1" }, "rev_1"))?.events ?? [];

test("C14: marks, comments, drafts and the decision are there for the next page", async () => {
	const command = await madeUpCommand();
	const { provider, review, work } = await pageOn(command);
	const onLine = await provider.anchor(review, files.changed, line);
	const onFile = await provider.anchor(review, files.binary);

	await work.mark(review, files.changed, digest);
	await work.mark(review, files.binary, digest);
	await work.unmark(review, files.binary);
	await work.keepDraft(review, onLine, "Why 3?");
	await work.addComment(review, onLine, "Why 3?");
	await work.addComment(review, onFile, "Gone.");
	const [kept, gone] = (await work.read(review)).notes.comments;
	await work.removeComment(review, gone?.id ?? "");
	await work.removeComment(review, kept?.id ?? "");
	if (kept !== undefined) {
		await work.restoreComment(review, kept);
	}
	await work.keepDraft(review, onFile, "Half a th");
	await work.keepDraft(review, onFile, "Half a thought");
	await work.decide(review, "comment", "Later.");
	await work.decide(review, "approve", "");

	const before = await work.read(review);
	expect(before.marks.filter(isActive).map(({ fileId }) => fileId)).toEqual([files.changed]);
	expect(before.notes).toMatchObject({
		comments: [{ id: kept?.id, anchor: onLine, body: "Why 3?" }],
		drafts: [{ anchor: onFile, body: "Half a thought" }],
		decision: {
			kind: "approve",
			body: "",
			comparisonId: "cmp_1",
			head: review.manifest.comparison.head,
		},
	});
	const next = await pageOn(command);
	expect(await next.work.read(next.review)).toEqual(before);
	expect(new Set(eventsOf(command).map(({ operationId }) => operationId)).size).toBe(10);
});

test("C14: a draft typed quickly ends as its last text, and one emptied is gone", async () => {
	const command = await madeUpCommand();
	const forward = command.fetchAs("user_1");
	let puts = 0;
	// Each draft takes less time than the one before, so without a turn the first would land last.
	const provider = liveReviews(async (url, init) => {
		if (init?.method === "PUT") {
			puts += 1;
			const wait = Math.max(0, 15 - puts * 5);
			await new Promise((resolve) => {
				setTimeout(resolve, wait);
			});
		}
		return forward(url, init);
	});
	const review = await provider.open("rev_1");
	const anchor = provider.anchor(review, files.changed, line);
	const place = { fileId: files.changed, line, anchor };
	await Promise.all(["a", "ab", "abc"].map((body) => provider.work.keepDraft(review, place, body)));
	expect(command.drafts().map(({ body }) => body)).toEqual(["abc"]);
	await provider.work.keepDraft(review, place, "  ");
	expect(command.drafts()).toEqual([]);
	expect((await provider.work.read(review)).notes.drafts).toEqual([]);
});

test("C14: another reviewer's comments and decision are never shown as one's own", async () => {
	const command = await madeUpCommand();
	const other = liveReviews(command.fetchAs("user_2"));
	const theirs = await other.open("rev_1");
	const place = await other.anchor(theirs, files.changed);
	await other.work.addComment(theirs, place, "Theirs.");
	await other.work.decide(theirs, "approve", "");
	await other.work.setResolved(theirs, "ev_1", true);
	const { review, work } = await pageOn(command);
	expect(review.scope.reviewerId).toBe("user_1");
	expect(await work.read(review)).toEqual({
		marks: [],
		notes: { comments: [], drafts: [], resolvedFindings: [] },
	});
});

test("C7: the review has its title, the run's notices and each file's patch", async () => {
	const made = await madeUpReview();
	const { provider, review } = await pageOn(await madeUpCommand());
	expect(review).toMatchObject({ id: "rev_1", title: "limit-retries", commits: null, checks: [] });
	expect(review.full).toBe(review.manifest);
	await vi.waitFor(() => expect(provider.notices.value).toHaveLength(1));
	expect(provider.start.value?.reviewId).toBe("rev_1");
	expect(await provider.patch(review, files.changed)).toEqual(made.patches[0]);
	expect((await provider.patch(review, files.binary)).content).toEqual({
		kind: "unavailable",
		reason: "binary",
	});
});

test("C7: what the review doesn't have is not found, in the words of a recorded one", async () => {
	const { provider, review } = await pageOn(await madeUpCommand());
	for (const [asked, message] of [
		[provider.open("rev_2"), "There is no review “rev_2”."],
		[provider.open("rev_1", "cmp_9"), "This review has no comparison “cmp_9”."],
		[provider.patch(review, "file_x"), "This review has no changed file “file_x”."],
		[provider.anchor(review, "file_x"), "This review has no file “file_x”."],
		[
			provider.anchor(review, files.changed, { side: "new", number: 99 }),
			"This review has no line “new-99”.",
		],
	] as const) {
		await expect(asked).rejects.toBeInstanceOf(NotFoundError);
		await expect(asked).rejects.toThrow(message);
	}
	await expect(provider.patch(review, files.lost)).rejects.toThrow("no longer here");
	expect(provider.problem.value).toBeUndefined();
});

test("C17: the page reports each milestone once, however often it shows", async () => {
	const command = await madeUpCommand();
	const { provider } = await pageOn(command);
	for (const milestone of ["map", "patch", "map", "patch"] as const) {
		provider.reached(milestone);
	}
	await vi.waitFor(() =>
		expect(
			command.received
				.filter(({ path }) => path === "/api/local/milestones")
				.map(({ method, body }) => [method, body]),
		).toEqual([
			["POST", { name: "map" }],
			["POST", { name: "patch" }],
		]),
	);
});

const refusedActions: Array<
	[string, (page: Awaited<ReturnType<typeof pageOn>>, place: Anchor) => Promise<object>]
> = [
	["a mark", ({ work, review }) => work.mark(review, files.changed, digest)],
	["a comment", ({ work, review }, place) => work.addComment(review, place, "Why?")],
	["a decision", ({ work, review }) => work.decide(review, "approve", "")],
	["a resolved finding", ({ work, review }) => work.setResolved(review, "ev_1", true)],
];

test.each(refusedActions)(
	"C14: %s that can't reach the server isn't shown as saved, and says so until one is",
	async (_, act) => {
		const command = await madeUpCommand();
		const page = await pageOn(command);
		const { provider, review, work, set } = page;
		const place = await provider.anchor(review, files.changed, line);
		const before = await work.read(review);
		set("down");
		await expect(act(page, place)).rejects.toThrow(new NotSavedError(stopped));
		expect(provider.problem.value).toBe(stopped);
		expect(await work.read(review)).toEqual(before);
		set("up");
		await act(page, place);
		expect(provider.problem.value).toBeUndefined();
		expect(await work.read(review)).not.toEqual(before);
		expect(await saved(command)).toHaveLength(1);
	},
);

test.each(refusedActions)(
	"C14: %s whose answer was lost is sent again as the same request, and counts once",
	async (_, act) => {
		const command = await madeUpCommand();
		const page = await pageOn(command);
		const place = await page.provider.anchor(page.review, files.changed, line);
		page.set("lost");
		await expect(act(page, place)).rejects.toBeInstanceOf(NotSavedError);
		page.set("up");
		await act(page, place);
		const [first, again] = eventsOf(command);
		expect(again).toEqual(first);
		expect(await saved(command)).toHaveLength(1);
		const next = await pageOn(command);
		expect(await next.work.read(next.review)).toEqual(await page.work.read(page.review));

		// It's done, so doing it again is something new.
		await act(page, place);
		expect(eventsOf(command)[2]?.operationId).not.toBe(first?.operationId);
	},
);

test("C14: a lost action that another one replaced is never sent again", async () => {
	const command = await madeUpCommand();
	const { review, work, set } = await pageOn(command);
	set("lost");
	await expect(work.decide(review, "approve", "")).rejects.toBeInstanceOf(NotSavedError);
	set("up");
	const savedKind = async () => {
		const next = await pageOn(command);
		return (await next.work.read(next.review)).notes.decision?.kind;
	};
	await work.decide(review, "comment", "Wait.");
	expect(await savedKind()).toBe("comment");
	await work.decide(review, "approve", "");
	expect(await savedKind()).toBe("approve");
});

test("C14: a comment whose draft couldn't be taken off is added once, by the retry", async () => {
	const command = await madeUpCommand();
	const forward = command.fetchAs("user_1");
	let isRefusing = false;
	const provider = liveReviews((url, init) => {
		if (isRefusing && init?.method === "PUT") {
			throw new TypeError("Failed to fetch");
		}
		return forward(url, init);
	});
	const review = await provider.open("rev_1");
	const place = await provider.anchor(review, files.changed, line);
	await provider.work.keepDraft(review, place, "Why?");
	isRefusing = true;
	const adding = provider.work.addComment(review, place, "Why?");
	await expect(adding).rejects.toThrow(stopped);
	isRefusing = false;
	const { comments, drafts } = await provider.work.addComment(review, place, "Why?");
	expect([comments.length, drafts.length, command.drafts().length]).toEqual([1, 0, 0]);
	expect(await saved(command)).toHaveLength(1);
});

test("C14: a draft that wasn't saved is a problem until that draft is, or its comment", async () => {
	const { provider, review, work, set } = await pageOn(await madeUpCommand());
	const onLine = await provider.anchor(review, files.changed, line);
	const onFile = await provider.anchor(review, files.changed);
	const lose = async () => {
		set("down");
		await expect(work.keepDraft(review, onLine, "Why 3?")).rejects.toThrow(stopped);
		set("up");
	};

	await lose();
	await work.mark(review, files.changed, digest);
	await work.keepDraft(review, onFile, "Another place.");
	await work.addComment(review, onFile, "Another place.");
	expect(provider.problem.value).toBe(stopped);
	// The same line, whose anchor is asked for again.
	const anchor = provider.anchor(review, files.changed, line);
	await work.keepDraft(review, { fileId: files.changed, line, anchor }, "Why 3?");
	expect(provider.problem.value).toBeUndefined();

	await lose();
	await work.addComment(review, onLine, "Why 3?");
	expect(provider.problem.value).toBeUndefined();
});

test("C7: once the review has moved on, nothing more is saved from this page", async () => {
	const made = await madeUpReview();
	const command = await madeUpCommand(made);
	const { provider, review, work } = await pageOn(command);
	command.host.move("rev_1", movedOn(made));
	await expect(work.mark(review, files.changed, digest)).rejects.toThrow(movedText);
	expect(provider.problem.value).toBe(movedText);
	expect((await work.read(review)).marks).toEqual([]);
	const place = await provider.anchor(review, files.changed, line);
	await expect(work.addComment(review, place, "Why 3?")).rejects.toThrow(movedText);
	// A draft stays with the comparison it was typed on, so its text isn't lost.
	await work.keepDraft(review, place, "Why 3?");
	expect(command.drafts()).toEqual([{ anchor: place, body: "Why 3?" }]);
	// What was open can still be read.
	expect(await provider.patch(review, files.changed)).toEqual(made.patches[0]);
});

test("earlier: C11 a draft is listed once the review has moved on, until it's discarded", async () => {
	const made = await madeUpReview();
	const command = await madeUpCommand(made);
	const { provider: before, review, work } = await pageOn(command);
	await work.keepDraft(review, await before.anchor(review, files.changed, line), "Why 3?");
	expect(before.sync?.oldDrafts?.value).toEqual([]);
	command.host.move("rev_1", movedOn(made));

	const { provider, review: later, set } = await pageOn(command);
	expect((await provider.work.read(later)).notes.drafts).toEqual([]);
	const listed = [{ spot: { fileId: files.changed, line }, body: "Why 3?" }];
	expect(provider.sync?.oldDrafts?.value).toMatchObject(listed);
	const id = provider.sync?.oldDrafts?.value[0]?.id ?? "";

	// One that isn't thrown away for good stays, and the page says why.
	set("down");
	await provider.sync?.discard?.(id);
	expect(provider.sync?.oldDrafts?.value).toMatchObject(listed);
	expect(provider.problem.value).toBe(stopped);
	set("up");
	await provider.sync?.discard?.(id);
	expect(provider.sync?.oldDrafts?.value).toEqual([]);
	expect(provider.problem.value).toBeUndefined();
	expect(command.drafts()).toEqual([]);
});

test("earlier: the command says what was done before, and nothing when it has no such route", async () => {
	const made = await madeUpReview();
	const command = await madeUpCommand(made);
	const { review, work } = await pageOn(command);
	await work.mark(review, files.changed, digest);
	command.host.move("rev_1", await pushedOn(made));
	const { provider, review: later, set } = await pageOn(command);
	expect(await provider.earlier?.(later)).toMatchObject({
		comparisonId: "cmp_2",
		reopened: [{ fileId: files.changed, reason: "patch", on: { comparisonId: "cmp_1" } }],
	});
	set("down");
	await expect(provider.earlier?.(later)).rejects.toThrow();

	const older = liveReviews(async () =>
		Response.json({ code: "not_found", message: "Nothing was found here." }, { status: 404 }),
	);
	expect(await older.earlier?.(later)).toBeUndefined();
});

test("C14: any other refusal says what the server said", async () => {
	const { provider, review, work } = await pageOn(await madeUpCommand());
	const body = "a".repeat(300 * 1024);
	const adding = work.addComment(review, await provider.anchor(review, files.changed), body);
	await expect(adding).rejects.toThrow("This wasn't saved. The request is too large.");
	// The place itself may be what's missing.
	const nowhere = { side: "new", number: 99 } as const;
	const anchor = provider.anchor(review, files.changed, nowhere);
	const place = { fileId: files.changed, line: nowhere, anchor };
	await expect(work.keepDraft(review, place, "x")).rejects.toThrow(
		"This wasn't saved. This review has no line “new-99”.",
	);
});

test("C14: with no session, every call says to run mergemap again", async () => {
	const logged = vi.spyOn(console, "error").mockImplementation(() => {});
	const command = await madeUpCommand();
	const forward = command.fetchAs("user_1");
	let fetch: Fetch = command.fetchAs(undefined);
	const provider = liveReviews((url, init) => fetch(url, init));
	await expect(provider.open("rev_1")).rejects.toThrow(noSession);

	fetch = forward;
	const review = await provider.open("rev_1");
	const place = await provider.anchor(review, files.changed);
	await provider.work.keepDraft(review, place, "Saved.");
	expect(provider.problem.value).toBeUndefined();

	fetch = command.fetchAs(undefined);
	for (const ask of [
		() => provider.patch(review, files.changed),
		() => provider.anchor(review, files.changed),
		() => provider.work.mark(review, files.changed, digest),
		() => provider.work.keepDraft(review, place, "Not saved."),
	]) {
		await expect(ask()).rejects.toThrow(noSession);
		expect(provider.problem.value).toBe(noSession);
	}
	provider.reached("map");
	await vi.waitFor(() => expect(logged).toHaveBeenCalledTimes(2));
	vi.restoreAllMocks();
});

test("C14: a server that stopped before the page opened says so", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	const provider = liveReviews(() => Promise.reject(new TypeError("Failed to fetch")));
	await expect(provider.open("rev_1")).rejects.toThrow("Mergemap has stopped. Run mergemap again.");
	vi.restoreAllMocks();
});

test("C14: a local review takes no undo and no finding it doesn't have", async () => {
	const { review, work } = await pageOn(await madeUpCommand());
	await expect(work.undoGroup(review, "batch")).rejects.toThrow("marked no group with that ID");
	await expect(work.setResolved(review, "ev", true)).rejects.toThrow("no finding");
	expect((await work.read(review)).notes.resolvedFindings).toEqual([]);
	await expect(work.read(review, "cmp_2")).rejects.toBeInstanceOf(NotFoundError);
});

test("a finding resolved here is resolved on the next page, until it's opened again", async () => {
	const command = await madeUpCommand();
	const { review, work, provider } = await pageOn(command);
	expect(provider.resolvesFindings).toBe(true);
	const resolved = [{ evidenceId: "ev_1" }];
	expect((await work.setResolved(review, "ev_1", true)).resolvedFindings).toEqual(resolved);
	const next = await pageOn(command);
	expect((await next.work.read(next.review)).notes.resolvedFindings).toEqual(resolved);
	expect((await next.work.setResolved(next.review, "ev_1", false)).resolvedFindings).toEqual([]);
	const last = await pageOn(command);
	expect((await last.work.read(last.review)).notes.resolvedFindings).toEqual([]);
	expect(eventsOf(command).map(({ action }) => action.kind)).toEqual([
		"resolve-finding",
		"reopen-finding",
	]);
});

test("the page has every citation problem of the run, apart from its notices", async () => {
	const command = await madeUpCommand();
	const problems = Array.from({ length: 7 }, (_, index) => `The citation ${index} has no link.`);
	command.launch.citationProblems = problems;
	const { provider } = await pageOn(command);
	const { work } = await storesOn(provider);
	await vi.waitFor(() => expect(work.citationProblems).toEqual(problems));
	expect(work.notices).toHaveLength(1);
});

const rangeAt = (side: "old" | "new", startLine: number, endLine = startLine) => ({
	side,
	startLine,
	endLine,
});
test("lines of a changed and of an unchanged file are read, on the side that's asked", async () => {
	const { provider, review } = await pageOn(await madeUpCommand());
	expect(await provider.lines(review, files.changed, rangeAt("old", 2))).toEqual({
		firstLine: 2,
		lines: ["export const retries = 2;\n"],
	});
	expect(await provider.lines(review, files.changed, rangeAt("new", 2))).toEqual({
		firstLine: 2,
		lines: ["export const retries = 3;\n"],
	});
	expect((await provider.lines(review, files.unchanged, rangeAt("new", 1, 9))).lines).toHaveLength(
		1,
	);
	const past = provider.lines(review, files.unchanged, rangeAt("new", 2));
	await expect(past).rejects.toThrow(new NotFoundError("This review has no line “new-2”."));
	const binary = provider.lines(review, files.binary, rangeAt("new", 1));
	await expect(binary).rejects.toBeInstanceOf(NoTextError);
});

async function storesOn(provider: ReviewProvider) {
	const pinia = createPinia();
	createApp({ render: () => null })
		.use(pinia)
		.provide(reviewProviderKey, provider);
	const [reviews, work, sync] = [useReviewStore(pinia), useWorkStore(pinia), useSyncStore(pinia)];
	const findings = useFindingsStore(pinia);
	await reviews.open("rev_1");
	await vi.waitFor(() => expect(work.isRead).toBe(true));
	return { reviews, work, sync, findings };
}

test("C14: the store says whether each action was saved, and shows only what was", async () => {
	const { provider, set } = await pageOn(await madeUpCommand());
	const { work } = await storesOn(provider);
	set("down");
	expect(await work.toggleMark(files.changed)).toBe(false);
	expect(await work.decide("approve", "")).toBe(false);
	expect(work).toMatchObject({ saving: false, problem: stopped, notes: { comments: [] } });
	expect([...work.marked]).toEqual([]);
	set("up");
	expect(await work.toggleMark(files.changed)).toBe(true);
	expect(work).toMatchObject({ saving: true, problem: undefined });
	expect([...work.marked]).toEqual([files.changed]);
	expect(await work.toggleMark(files.changed)).toBe(true);
	expect([...work.marked]).toEqual([]);
});

test("C14: the store holds a draft's last text until it's saved, on its own review only", async () => {
	const { provider, review, set } = await pageOn(await madeUpCommand());
	const { reviews, work } = await storesOn(provider);
	const place = await provider.anchor(review, files.changed, line);
	const held = () => work.unsaved.map(({ body }) => body);

	const first = work.keepDraft(place, "W");
	const second = work.keepDraft(place, "Why?");
	expect(held()).toEqual(["Why?"]);
	expect(await first).toBe(true);
	expect(held()).toEqual(["Why?"]);
	expect(await second).toBe(true);
	expect(held()).toEqual([]);

	set("down");
	expect(await work.keepDraft(place, "Why 3?")).toBe(false);
	expect(work.unsaved).toMatchObject([{ fileId: files.changed, line, body: "Why 3?" }]);
	set("up");
	await reviews.open("rev_2");
	expect(held()).toEqual([]);
	await reviews.open("rev_1");
	expect(held()).toEqual(["Why 3?"]);
	expect(await work.addComment(place, "Why 3?")).toBe(true);
	expect(held()).toEqual([]);
});

const shares = { isSharing: true, signInNeeded: false };
type Items = LocalSync["items"];
const pending = { kind: "snapshot", id: "snap_1", state: "pending" } as const;

/** A page on a command that syncs, with what the page's own surroundings are. */
async function syncedPage(items: Items = [], page?: Watched) {
	const command = await madeUpCommand();
	command.setSync(() => ({ ...shares, items }));
	const forward = command.fetchAs("user_1");
	/** Holds the sync's answers back while it's set. */
	let gate: Promise<void> | undefined;
	const provider = liveReviews(async (url, init) => {
		const answer = await forward(url, init);
		if (url.endsWith("/sync")) {
			await gate;
		}
		return answer;
	}, page);
	const review = await provider.open("rev_1");
	await vi.waitFor(() => expect(provider.sync?.items.value).toBeDefined());
	const syncsAs = (method: string) => () =>
		command.received.filter((it) => it.method === method && it.path.endsWith("/sync")).length;
	return {
		command,
		provider,
		review,
		/** How often the page asked where things stand. */
		asked: syncsAs("GET"),
		/** How often it had the command sync. */
		synced: syncsAs("POST"),
		items: () => provider.sync?.items.value,
		hold(until: Promise<void> | undefined) {
			gate = until;
		},
	};
}

test("C21 the report shows the state that the command gives, with its reason", async () => {
	const { review, items } = await syncedPage([
		{ kind: "snapshot", id: "snap_1", state: "failed", reason: "not-on-pull-request" },
	]);
	expect(items()).toEqual([
		{
			id: "snap_1",
			about: { kind: "report" },
			state: "failed",
			reason:
				"The base and the head of this review aren't the pull request's. Push your commits, then run mergemap again.",
			isElsewhere: review.manifest.snapshotId !== "snap_1",
			canRetry: false,
			canDiscard: false,
		},
	]);
});

test("C21 an action is pending until the command says it's synced", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const { command, provider, review, items, asked } = await syncedPage();
		expect(items()).toEqual([]);
		await provider.work.mark(review, files.changed, digest);
		const [event] = eventsOf(command);
		const id = event?.operationId ?? "";
		// Before the command's sync has seen it, too.
		expect(items()).toMatchObject([{ id, state: "pending", about: { action: event?.action } }]);
		command.setSync(() => ({ ...shares, items: [{ kind: "event", id, state: "pending" }] }));
		await provider.work.unmark(review, files.changed);
		await vi.waitFor(() => expect(items()).toHaveLength(1));
		command.setSync(() => ({ ...shares, items: [] }));
		const before = asked();
		await vi.advanceTimersByTimeAsync(4900);
		expect(asked()).toBe(before);
		await vi.advanceTimersByTimeAsync(200);
		await vi.waitFor(() => expect(items()).toEqual([]));
		// Nothing is pending, so nothing asks.
		await vi.advanceTimersByTimeAsync(60_000);
		expect(asked()).toBe(before + 1);
	} finally {
		vi.useRealTimers();
	}
});

test("C21 an answer from before an action never calls it synced", async () => {
	const { provider, review, items, hold, asked } = await syncedPage();
	const { promise, resolve: release } = Promise.withResolvers<void>();
	hold(promise);
	await provider.work.mark(review, files.changed, digest);
	await vi.waitFor(() => expect(asked()).toBe(2));
	await provider.work.decide(review, "approve", "");
	expect(items()).toHaveLength(2);
	const states: Array<number | undefined> = [];
	const { stop } = watch(items, (now) => states.push(now?.length), { flush: "sync" });
	hold(undefined);
	release();
	await vi.waitFor(() => expect(items()).toEqual([]));
	stop();
	// The first answer was asked for before the decision, so only the second one counts.
	expect(asked()).toBe(3);
	expect(states).toEqual([0]);
});

test("C21 what an earlier page did shows as restricted or failed, with its reason", async () => {
	const command = await madeUpCommand();
	const first = await pageOn(command);
	const place = await first.provider.anchor(first.review, files.changed, line);
	await first.work.addComment(first.review, place, "Why 3?");
	await first.work.decide(first.review, "approve", "");
	const [comment, decision] = eventsOf(command).map(({ operationId }) => operationId);
	command.setSync(() => ({
		...shares,
		items: [
			{ kind: "event", id: comment ?? "", state: "restricted", reason: "holds-an-access-token" },
			{ kind: "event", id: decision ?? "", state: "failed", reason: "no-access" },
			{ kind: "event", id: "unreadable-1", state: "failed", reason: "unreadable" },
			{ kind: "event", id: "op_sent", state: "synced" },
		],
	}));
	const { provider } = await pageOn(command);
	await vi.waitFor(() => expect(provider.sync?.items.value).toHaveLength(3));
	expect(provider.sync?.items.value).toMatchObject([
		{
			about: { action: { kind: "add-comment", body: "Why 3?" } },
			state: "restricted",
			reason:
				"The text looks like it holds an access token, so it stays on this machine. To share the comment, remove it and write it again without that text. If it holds no secret, use other words.",
			isElsewhere: false,
		},
		{
			about: { action: { kind: "decide" } },
			state: "failed",
			reason: "Your account can't reach this review on Mergemap.",
			isElsewhere: false,
		},
		{ about: { kind: "unknown" }, state: "failed", isElsewhere: true },
	]);
	const { reviews } = await storesOn(provider);
	expect(reviews.state.status).toBe("ready");
	// Only what isn't known yet is looked up, after the last event that was read.
	const looks = () =>
		command.received.flatMap(({ path }) => path.match(/events\?after=(\d+)/)?.[1] ?? []);
	expect(looks()).toEqual(["0"]);
	await provider.open("rev_1");
	await first.work.mark(first.review, files.changed, digest);
	const mark = eventsOf(command).at(-1)?.operationId ?? "";
	command.setSync(() => ({
		...shares,
		items: [
			{ kind: "event", id: "unreadable-1", state: "failed", reason: "unreadable" },
			{ kind: "event", id: mark, state: "failed", reason: "refused" },
		],
	}));
	await provider.open("rev_1");
	await vi.waitFor(() => expect(provider.sync?.items.value).toHaveLength(2));
	expect(provider.sync?.items.value?.[1]?.about).toMatchObject({ action: { kind: "mark-file" } });
	expect(looks()).toEqual(["0", "2"]);
});

const heldBack = (id = "") =>
	({ kind: "event", id, state: "restricted", reason: "holds-a-password" }) as const;
const passwordText = "The text looks like it holds a password, so it stays on this machine.";

test("a decision that was held back says how to share it, until a later one takes its place", async () => {
	const command = await madeUpCommand();
	const first = await pageOn(command);
	await first.work.decide(first.review, "comment", "password: hunter2");
	command.setSync(([held]) => ({ ...shares, items: [heldBack(held)] }));
	const before = await pageOn(command);
	await vi.waitFor(() => expect(before.provider.sync?.items.value).toHaveLength(1));
	const { sync } = await storesOn(before.provider);
	expect(sync.ofDecision(true)).toMatchObject({
		state: "restricted",
		reason: `${passwordText} To share the decision, update it without that text. If it holds no secret, use other words.`,
	});

	await before.work.decide(before.review, "comment", "Looks good.");
	// On the page it was made on, and on the next one.
	for (const { provider } of [before, await pageOn(command)]) {
		const stores = await storesOn(provider);
		await vi.waitFor(() => expect(stores.sync.ofDecision(true)).toEqual({ state: "synced" }));
		expect(stores.sync.items).toMatchObject([{ state: "restricted", reason: passwordText }]);
	}
});

test("a decision made while the earlier ones are looked up still counts as the last", async () => {
	const command = await madeUpCommand();
	const first = await pageOn(command);
	await first.work.decide(first.review, "comment", "password: hunter2");
	command.setSync(([held]) => ({ ...shares, items: [heldBack(held)] }));
	const { promise: gate, resolve: release } = Promise.withResolvers<void>();
	const forward = command.fetchAs("user_1");
	let isLookedUp = false;
	const provider = liveReviews(async (url, init) => {
		const answer = await forward(url, init);
		if (url.includes("/events?")) {
			isLookedUp = true;
			await gate;
		}
		return answer;
	});
	const review = await provider.open("rev_1");
	await vi.waitFor(() => expect(isLookedUp).toBe(true));
	await provider.work.decide(review, "comment", "Looks good.");
	release();
	const { sync } = await storesOn(provider);
	await vi.waitFor(() => expect(sync.items).toMatchObject([{ state: "restricted" }]));
	expect(sync.ofDecision(true)).toEqual({ state: "synced" });
});

test("the last of two decisions that were held back is never called synced", async () => {
	const command = await madeUpCommand();
	const first = await pageOn(command);
	await first.work.decide(first.review, "comment", "password: hunter2");
	await first.work.decide(first.review, "comment", "password: hunter3");
	command.setSync((ids) => ({ ...shares, items: ids.map((id) => heldBack(id)) }));
	const { sync } = await storesOn((await pageOn(command)).provider);
	await vi.waitFor(() => expect(sync.items).toHaveLength(2));
	expect(sync.ofDecision(true)).toMatchObject({
		state: "restricted",
		reason: expect.stringContaining("To share the decision"),
	});
});

test("a decision that was held back after a synced one isn't called synced, nor after a mark", async () => {
	const command = await madeUpCommand();
	const first = await pageOn(command);
	await first.work.decide(first.review, "comment", "Fine.");
	await first.work.decide(first.review, "comment", "password: hunter2");
	await first.work.mark(first.review, files.changed, digest);
	command.setSync(([, held]) => ({ ...shares, items: [heldBack(held)] }));
	const { sync } = await storesOn((await pageOn(command)).provider);
	await vi.waitFor(() => expect(sync.items).toHaveLength(1));
	expect(sync.ofDecision(true)).toMatchObject({ state: "restricted" });
});

test("a decision on another revision takes the place of none on this one", async () => {
	const command = await madeUpCommand();
	const first = await pageOn(command);
	await first.work.decide(first.review, "comment", "password: hunter2");
	command.setSync(([held]) => ({ ...shares, items: [heldBack(held)] }));
	const { provider, work } = await pageOn(command);
	command.host.move("rev_1", movedOn(await madeUpReview()));
	await work.decide(await provider.open("rev_1"), "comment", "Looks good.");
	command.host.move("rev_1", (await madeUpReview()).manifest);
	const { sync } = await storesOn(provider);
	await vi.waitFor(() => expect(sync.items).toMatchObject([{ isElsewhere: false }]));
	expect(sync.ofDecision(true)).toMatchObject({
		state: "restricted",
		reason: expect.stringContaining("To share the decision"),
	});
});

test("a comment that was held back stays restricted after a decision, and a mark has no advice", async () => {
	const command = await madeUpCommand();
	const { provider, review, work } = await pageOn(command);
	const place = await provider.anchor(review, files.changed, line);
	await work.addComment(review, place, "password: hunter2");
	await work.mark(review, files.changed, digest);
	await work.decide(review, "comment", "Looks good.");
	command.setSync(([comment, mark = ""]) => ({
		...shares,
		items: [heldBack(comment), { kind: "event", id: mark, state: "failed", reason: "refused" }],
	}));
	const { sync } = await storesOn((await pageOn(command)).provider);
	await vi.waitFor(() => expect(sync.items).toHaveLength(2));
	expect(sync.items.map(({ isReplaced }) => isReplaced)).toEqual([undefined, undefined]);
	expect(sync.items.map(({ reason }) => reason)).toEqual([
		`${passwordText} To share the comment, remove it and write it again without that text. If it holds no secret, use other words.`,
		"Mergemap refused it.",
	]);
});

test("C21 a command that doesn't sync is asked once, and one that doesn't share shows none", async () => {
	const older = await madeUpCommand();
	const { provider, review } = await pageOn(older);
	const asked = () => older.received.filter(({ path }) => path.endsWith("/sync"));
	await vi.waitFor(() => expect(asked()).toHaveLength(1));
	await provider.work.mark(review, files.changed, digest);
	await provider.work.unmark(review, files.changed);
	expect(provider.sync?.items.value).toBeUndefined();
	expect(provider.problem.value).toBeUndefined();
	expect(asked()).toHaveLength(1);

	const command = await madeUpCommand();
	command.setSync(() => ({
		isSharing: false,
		signInNeeded: true,
		items: [{ kind: "snapshot", id: "snap_1", state: "pending" }],
	}));
	const alone = await pageOn(command);
	await alone.work.mark(alone.review, files.changed, digest);
	await vi.waitFor(() =>
		expect(command.received.filter(({ path }) => path.endsWith("/sync"))).toHaveLength(2),
	);
	expect(alone.provider.sync?.items.value).toBeUndefined();
	expect(alone.provider.sync?.signInNeeded.value).toBe(false);
});

test("C21 the page asks when someone comes back to it, and not while nobody looks", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const onWake = vi.fn<Watched["onWake"]>();
		let isVisible = false;
		const { command, provider, asked } = await syncedPage([pending], {
			isVisible: () => isVisible,
			onWake,
		});
		await vi.advanceTimersByTimeAsync(60_000);
		expect(asked()).toBe(1);
		isVisible = true;
		command.setSync(() => ({ ...shares, signInNeeded: true, items: [pending] }));
		onWake.mock.calls[0]?.[0]();
		await vi.waitFor(() => expect(provider.sync?.signInNeeded.value).toBe(true));
		expect(asked()).toBe(2);
	} finally {
		vi.useRealTimers();
	}
});

test("C21 a report that another command sends too is asked about until it's settled", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const report = { kind: "snapshot", id: "snap_1" } as const;
		const { command, items, asked } = await syncedPage([
			{ ...report, state: "failed", reason: "conflict" },
		]);
		expect(items()).toMatchObject([
			{ state: "failed", reason: expect.stringContaining("tries again by itself") },
		]);
		const before = asked();
		command.setSync(() => ({ ...shares, items: [{ ...report, state: "synced" }] }));
		await vi.advanceTimersByTimeAsync(5100);
		await vi.waitFor(() => expect(items()).toEqual([]));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(asked()).toBe(before + 1);
	} finally {
		vi.useRealTimers();
	}
});

test("C21 a question that fails keeps what was pending, and is asked again", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const command = await madeUpCommand();
		command.setSync(() => ({ ...shares, items: [pending] }));
		const { provider, set } = await pageOn(command);
		await vi.waitFor(() => expect(provider.sync?.items.value).toHaveLength(1));
		set("down");
		await vi.advanceTimersByTimeAsync(5100);
		expect(provider.sync?.items.value).toHaveLength(1);
		expect(provider.problem.value).toBeUndefined();
		set("up");
		command.setSync(() => ({ ...shares, items: [] }));
		await vi.advanceTimersByTimeAsync(5100);
		await vi.waitFor(() => expect(provider.sync?.items.value).toEqual([]));
	} finally {
		vi.useRealTimers();
	}
});

test("C21 an item whose action can't be looked up still shows where it stands", async () => {
	const command = await madeUpCommand();
	const first = await pageOn(command);
	await first.work.decide(first.review, "approve", "");
	const id = eventsOf(command)[0]?.operationId ?? "";
	command.setSync(() => ({
		...shares,
		items: [{ kind: "event", id, state: "failed", reason: "refused" }],
	}));
	const forward = command.fetchAs("user_1");
	const provider = liveReviews(async (url, init) =>
		url.includes("/events?") ? Response.json({}, { status: 404 }) : forward(url, init),
	);
	await provider.open("rev_1");
	await vi.waitFor(() =>
		expect(provider.sync?.items.value).toMatchObject([
			{ about: { kind: "unknown" }, state: "failed", reason: "Mergemap refused it." },
		]),
	);
});

test("C21 a late answer for another review leaves the open one's states alone", async () => {
	const command = await madeUpCommand();
	const other = await madeUpCommand(await madeUpReview("rev_2"));
	const { snapshotId } = (await madeUpReview()).manifest;
	command.setSync(() => ({
		...shares,
		items: [{ kind: "snapshot", id: snapshotId, state: "failed", reason: "refused" }],
	}));
	const { promise: held, resolve: release } = Promise.withResolvers<void>();
	const provider = liveReviews(async (url, init) => {
		if (!url.includes("rev_2")) {
			return command.fetchAs("user_1")(url, init);
		}
		await held;
		const answer = await other.fetchAs("user_1")(url, init);
		if (!url.endsWith("/rev_2")) {
			return answer;
		}
		const review: ReviewAnswer = await answer.json();
		return Response.json({ ...review, manifest: { ...review.manifest, snapshotId: "snap_other" } });
	});
	const late = provider.open("rev_2");
	await provider.open("rev_1");
	release();
	await late;
	await vi.waitFor(() =>
		expect(provider.sync?.items.value).toMatchObject([{ state: "failed", isElsewhere: false }]),
	);
});

test("C5 C6 an earlier comparison shows its own work, files and diffs, and has no draft", async () => {
	const command = await madeUpCommand();
	const { provider, review, work } = await pageOn(command);
	await work.mark(review, files.changed, digest);
	await work.addComment(review, await provider.anchor(review, files.changed), "Why 3?");
	await work.keepDraft(review, await provider.anchor(review, files.changed, line), "Half a th");
	command.host.move("rev_1", await pushedOn(await madeUpReview()));
	const now = await provider.open("rev_1");
	expect((await work.read(now)).notes.drafts).toEqual([]);
	await work.keepDraft(now, await provider.anchor(now, files.changed, line), "Another");

	const earlier = await provider.open("rev_1", "cmp_1");
	expect(earlier.history).toMatchObject({
		opened: { comparisonId: "cmp_1" },
		reviewedId: "cmp_1",
		inLatest: { [files.changed]: files.changed },
	});
	const { marks, notes } = await work.read(earlier);
	expect(marks.map(({ fileId }) => fileId)).toEqual([files.changed]);
	expect(notes.comments.map(({ body }) => body)).toEqual(["Why 3?"]);
	expect(notes.drafts).toEqual([]);

	const since = await provider.open("rev_1", "cmp_2", "cmp_1");
	expect(since.manifest.files.map(({ newBlob }) => newBlob)).toContain(blobs.changedLater);
	expect(await work.read(since)).toEqual({
		marks: [],
		notes: { comments: [], drafts: [], resolvedFindings: [] },
	});
	const edited = since.manifest.files.find(({ newPath }) => newPath === "src/changed.ts");
	const patch = await provider.patch(since, edited?.fileId ?? "");
	expect(patch.comparisonId).toBe(since.manifest.comparison.id);
	expect(await provider.anchor(since, edited?.fileId ?? "")).toMatchObject({
		blob: blobs.changedLater,
	});
	const range = { side: "old", startLine: 1, endLine: 1 } as const;
	expect((await provider.lines(since, edited?.fileId ?? "", range)).lines).toHaveLength(1);

	const latest = await provider.open("rev_1");
	expect(latest.manifest.comparison.id).toBe("cmp_2");
	expect((await work.read(latest)).notes.drafts).toMatchObject([{ body: "Another" }]);
});

test("C3 a comparison that isn't there or was lost leads to the review as it is now", async () => {
	const command = await madeUpCommand();
	const { provider } = await pageOn(command);
	command.host.move("rev_1", await pushedOn(await madeUpReview()));
	for (const [asked, message] of [
		[provider.open("rev_1", "cmp_9"), "This review has no comparison “cmp_9”."],
		[provider.open("rev_1", "cmp_2", "cmp_9"), "This review has no comparison “cmp_9”."],
		[provider.open("rev_1", "cmp_9", "cmp_1"), "This review has no comparison “cmp_9”."],
	] as const) {
		await expect(asked).rejects.toBeInstanceOf(OtherRevisionError);
		await expect(asked).rejects.toThrow(message);
	}
	await expect(provider.open("rev_9", "cmp_1")).rejects.not.toBeInstanceOf(OtherRevisionError);

	command.host.lose("rev_1", "snap_1");
	const lost = provider.open("rev_1", "cmp_1");
	await expect(lost).rejects.toBeInstanceOf(OtherRevisionError);
	await expect(lost).rejects.toThrow("This comparison can't be read any more.");
});

/** Long enough for what the page does by itself to be done. */
const aMoment = () =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, 20);
	});

/** Someone at a page, who can look away and come back. */
function someone() {
	const wakes: Array<() => void> = [];
	const page = {
		isVisible: () => seen.isLooking,
		onWake: (wake: () => void) => void wakes.push(wake),
	};
	const seen = {
		isLooking: true,
		page,
		comeBack: () => {
			for (const wake of wakes) {
				wake();
			}
		},
	};
	return seen;
}

/** A page that shows everything, on a command that took something in when a test says so. */
async function followingPage() {
	const who = someone();
	const page = await syncedPage([], who.page);
	const { command, provider, review } = page;
	let takenIn: number | undefined;
	command.setSync(() => ({ ...shares, items: [], takenIn }));
	const { work, findings } = await storesOn(provider);
	return {
		...page,
		who,
		store: work,
		place: await provider.anchor(review, files.changed, line),
		/** The reviewer's work on the service, as another page of the same command does it. */
		there: await pageOn(command),
		takeIn: (sequence: number) => (takenIn = sequence),
		shown: () => ({
			marked: [...work.marked],
			comments: work.notes.comments.map(({ body }) => body),
			decision: work.notes.decision?.kind,
			open: findings.open.map(({ id }) => id),
		}),
	};
}

test("back: C21 what came back shows with no reload, and an open editor keeps its text", async () => {
	const { there, place, who, takeIn, shown, store } = await followingPage();
	await store.keepDraft(place, "What I was wri");
	const [finding = ""] = shown().open;
	expect(finding).toBe("ev_1");

	await there.work.mark(there.review, files.changed, digest);
	await there.work.addComment(
		there.review,
		await there.provider.anchor(there.review, files.binary),
		"From there.",
	);
	await there.work.decide(there.review, "approve", "");
	await there.work.setResolved(there.review, finding, true);
	expect(shown()).toMatchObject({ marked: [], comments: [], decision: undefined });
	takeIn(4);
	who.comeBack();

	await vi.waitFor(() => {
		expect(shown()).toMatchObject({
			marked: [files.changed],
			comments: ["From there."],
			decision: "approve",
		});
		expect(shown().open).not.toContain(finding);
	});
	expect(store.notes.drafts.map(({ body }) => body)).toEqual(["What I was wri"]);

	// An unmark and a removal come back too.
	await there.work.unmark(there.review, files.changed);
	await there.work.removeComment(there.review, store.notes.comments[0]?.id ?? "");
	takeIn(6);
	who.comeBack();
	await vi.waitFor(() => expect(shown()).toMatchObject({ marked: [], comments: [] }));
	expect(store.notes.drafts).toHaveLength(1);
});

test("back: C21 the page has the command sync as it opens, on coming back and every 30 s while it's visible", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const who = someone();
		const { asked, synced } = await syncedPage([], who.page);
		await vi.waitFor(() => expect(synced()).toBe(1));
		await vi.advanceTimersByTimeAsync(29_000);
		expect(synced()).toBe(1);
		await vi.advanceTimersByTimeAsync(1100);
		await vi.waitFor(() => expect(synced()).toBe(2));
		await vi.advanceTimersByTimeAsync(30_100);
		await vi.waitFor(() => expect(synced()).toBe(3));

		who.isLooking = false;
		await vi.advanceTimersByTimeAsync(300_000);
		expect(synced()).toBe(3);

		who.isLooking = true;
		who.comeBack();
		await vi.waitFor(() => expect(synced()).toBe(4));
		await vi.advanceTimersByTimeAsync(30_100);
		await vi.waitFor(() => expect(synced()).toBe(5));
		// Nothing was done here, so nothing else is asked.
		expect(asked()).toBe(2);
	} finally {
		vi.useRealTimers();
	}
});

test("back: C21 someone who comes back while a sync is on its way gets another one", async () => {
	const who = someone();
	const command = await madeUpCommand();
	command.setSync(() => ({ ...shares, items: [] }));
	const forward = command.fetchAs("user_1");
	const { promise: opened, resolve: open } = Promise.withResolvers<void>();
	let syncs = 0;
	const provider = liveReviews(async (url, init) => {
		if (url.endsWith("/sync") && init?.method === "POST") {
			syncs += 1;
			await opened;
		}
		return forward(url, init);
	}, who.page);
	await provider.open("rev_1");
	await vi.waitFor(() => expect(syncs).toBe(1));
	who.comeBack();
	await aMoment();
	expect(syncs).toBe(1);
	open();
	await vi.waitFor(() => expect(syncs).toBe(2));
	await aMoment();
	expect(syncs).toBe(2);
});

test("back: C21 a page whose command shares nothing never has it sync", async () => {
	const who = someone();
	const command = await madeUpCommand();
	command.setSync(() => ({ isSharing: false, signInNeeded: false, items: [] }));
	const provider = liveReviews(command.fetchAs("user_1"), who.page);
	await provider.open("rev_1");
	who.comeBack();
	await aMoment();
	const methods = command.received.flatMap(({ method, path }) =>
		path.endsWith("/sync") ? [method] : [],
	);
	expect(new Set(methods)).toEqual(new Set(["GET"]));
});

test("back: C21 what is done here while the work is read again isn't lost", async () => {
	const { there, command, provider, review, who, takeIn, shown, store } = await followingPage();
	await there.work.decide(there.review, "approve", "");
	takeIn(1);
	who.comeBack();
	const [isSaved] = await Promise.all([
		store.toggleMark(files.changed),
		store.decide("comment", ""),
	]);
	expect(isSaved).toBe(true);
	await vi.waitFor(() => expect(shown()).toMatchObject({ marked: [files.changed] }));
	await aMoment();
	expect(shown()).toMatchObject({ marked: [files.changed], decision: "comment" });
	expect((await provider.work.read(review)).marks).toHaveLength(1);
	expect(await saved(command)).toHaveLength(3);
});

test("back: C21 work that couldn't be read again is read with the next answer", async () => {
	const who = someone();
	const command = await madeUpCommand();
	command.setSync(() => ({ ...shares, items: [] }));
	const forward = command.fetchAs("user_1");
	let isFailing = false;
	const provider = liveReviews(async (url, init) => {
		if (isFailing && url.endsWith("/reviews/rev_1")) {
			throw new TypeError("Failed to fetch");
		}
		return forward(url, init);
	}, who.page);
	const { work } = await storesOn(provider);
	const there = await pageOn(command);
	await there.work.decide(there.review, "approve", "");
	isFailing = true;
	command.setSync(() => ({ ...shares, items: [], takenIn: 1 }));
	who.comeBack();
	await aMoment();
	expect(work.notes.decision).toBeUndefined();
	expect(work.problem).toBeUndefined();

	isFailing = false;
	who.comeBack();
	await vi.waitFor(() => expect(work.notes.decision?.kind).toBe("approve"));
});

test("back: C21 a decision from before one that came back is the replaced one", async () => {
	const { there, command, provider, who } = await followingPage();
	const replaced = () =>
		provider.sync?.items.value?.map(({ isReplaced }) => isReplaced === true) ?? [];
	await there.work.decide(there.review, "comment", "");
	const [first = ""] = (await saved(command)).map(({ operationId }) => operationId);
	command.setSync(() => ({ ...shares, items: [heldBack(first)] }));
	who.comeBack();
	await vi.waitFor(() => expect(replaced()).toEqual([false]));

	// Another one made here comes after what's known already.
	await there.work.decide(there.review, "approve", "");
	const second = (await saved(command)).at(-1)?.operationId ?? "";
	command.setSync(() => ({ ...shares, items: [heldBack(first), heldBack(second)] }));
	who.comeBack();
	await vi.waitFor(() => expect(replaced()).toEqual([true, false]));

	// The service has the first one after the second, which only the order of the events says.
	const held = command.host.events;
	command.host.events = async (...asked) => {
		const answer = await held(...asked);
		return answer && { ...answer, events: answer.events.toReversed() };
	};
	command.setSync(() => ({
		...shares,
		items: [heldBack(first), heldBack(second)],
		takenIn: 2,
	}));
	who.comeBack();
	await vi.waitFor(() => expect(replaced()).toEqual([false, true]));
});

/** A page whose requests wait at a gate, each by its method and the end of its address. */
async function gatedPage(command: Command, who = someone()) {
	const forward = command.fetchAs("user_1");
	const gates = new Map<string, Promise<void>>();
	const waiting: Array<string> = [];
	const provider = liveReviews(async (url, init) => {
		const answer = await forward(url, init);
		const request = `${init?.method ?? "GET"} ${url.split("/").at(-1)}`;
		const gate = gates.get(request);
		if (gate !== undefined) {
			waiting.push(request);
			await gate;
		}
		return answer;
	}, who.page);
	return {
		who,
		provider,
		/** Holds back the answers to one request, until what it gives is called. */
		hold(request: string) {
			const { promise, resolve } = Promise.withResolvers<void>();
			gates.set(request, promise);
			return () => {
				gates.delete(request);
				resolve();
			};
		},
		waitingFor: (request: string) =>
			vi.waitFor(() => expect(waiting.filter((it) => it === request)).not.toEqual([])),
	};
}

test("back: C21 a mark made while the work is on its way from the command isn't taken off", async () => {
	const command = await madeUpCommand();
	command.setSync(() => ({ ...shares, items: [] }));
	const { who, provider, hold, waitingFor } = await gatedPage(command);
	const { work } = await storesOn(provider);
	await aMoment();
	const there = await pageOn(command);
	await there.work.decide(there.review, "approve", "");
	const release = hold("GET rev_1");
	command.setSync(() => ({ ...shares, items: [], takenIn: 1 }));
	who.comeBack();
	await waitingFor("GET rev_1");
	// The answer on its way doesn't have this one.
	const marking = work.toggleMark(files.changed);
	await aMoment();
	release();
	expect(await marking).toBe(true);
	await vi.waitFor(() => expect(work.notes.decision?.kind).toBe("approve"));
	await aMoment();
	expect([...work.marked]).toEqual([files.changed]);
});

test("back: C21 what a slow sync took in shows, though something was done here meanwhile", async () => {
	const who = someone();
	const command = await madeUpCommand();
	command.setSync(() => ({ ...shares, items: [] }));
	const forward = command.fetchAs("user_1");
	/** What the command's sync waits for. */
	let opened = Promise.resolve();
	let syncs = 0;
	const provider = liveReviews(async (url, init) => {
		if (url.endsWith("/sync") && init?.method === "POST") {
			syncs += 1;
			// The command answers once it has synced.
			await opened;
		}
		return forward(url, init);
	}, who.page);
	const { work } = await storesOn(provider);
	await vi.waitFor(() => expect(syncs).toBe(1));
	await aMoment();
	const { promise, resolve: finish } = Promise.withResolvers<void>();
	opened = promise;
	who.comeBack();
	await vi.waitFor(() => expect(syncs).toBe(2));
	expect(await work.toggleMark(files.changed)).toBe(true);
	await aMoment();

	const there = await pageOn(command);
	await there.work.decide(there.review, "approve", "");
	command.setSync(() => ({ ...shares, items: [], takenIn: 2 }));
	finish();
	await vi.waitFor(() => expect(work.notes.decision?.kind).toBe("approve"));
	expect([...work.marked]).toEqual([files.changed]);
});

test("back: C21 what came back to the latest comparison changes nothing of an earlier one", async () => {
	const command = await madeUpCommand();
	command.setSync(() => ({ ...shares, items: [] }));
	const { who, provider } = await gatedPage(command);
	command.host.move("rev_1", await pushedOn(await madeUpReview()));
	const earlier = await provider.open("rev_1", "cmp_1");
	const there = await pageOn(command);
	await there.work.decide(there.review, "approve", "");
	command.setSync(() => ({ ...shares, items: [], takenIn: 1 }));
	who.comeBack();
	await aMoment();
	expect((await provider.work.read(earlier)).notes.decision).toBeUndefined();
});

/** What the page says of a review that moved on. */
const behind = ({ sync }: ReviewProvider) => [sync?.isBehind?.value, sync?.opensNewest?.value];

test("follow: C24 a page says that the review moved on after a refused write, and goes on once it's opened again", async () => {
	const made = await madeUpReview();
	const command = await madeUpCommand(made);
	command.setSync(() => ({ isSharing: false, signInNeeded: false, items: [] }));
	const { provider, review, work } = await pageOn(command);
	await aMoment();
	expect(behind(provider)).toEqual([false, true]);
	command.host.move("rev_1", await pushedOn(made));

	await expect(work.mark(review, files.changed, digest)).rejects.toThrow(movedText);
	expect(behind(provider)).toEqual([true, true]);
	await aMoment();
	expect(behind(provider)).toEqual([true, true]);

	const now = await provider.open("rev_1");
	expect(now.manifest.comparison.id).toBe("cmp_2");
	expect(behind(provider)).toEqual([false, true]);
	expect(provider.problem.value).toBeUndefined();
	await work.mark(now, files.changed, digest);
	await aMoment();
	expect(behind(provider)).toEqual([false, true]);
	expect((await saved(command)).at(-1)).toMatchObject({ comparisonId: "cmp_2" });
});

test("follow: C24 a page that someone comes back to says that the review moved on, shared or not", async () => {
	for (const isSharing of [true, false]) {
		const who = someone();
		const made = await madeUpReview();
		const command = await madeUpCommand(made);
		command.setSync(() => ({ isSharing, signInNeeded: false, items: [] }));
		const provider = liveReviews(command.fetchAs("user_1"), who.page);
		await provider.open("rev_1");
		await aMoment();
		command.host.move("rev_1", await pushedOn(made));
		expect(behind(provider)).toEqual([false, true]);

		who.comeBack();
		await vi.waitFor(() => expect(behind(provider)).toEqual([true, true]));
		// An earlier comparison is read-only already, and leads to the latest itself.
		await provider.open("rev_1", "cmp_1");
		await aMoment();
		expect(behind(provider)).toEqual([false, true]);
	}
});

test("follow: C25 a page whose run can't read the later comparison says that nothing opens it from here", async () => {
	const command = await madeUpCommand();
	const latest = { snapshotId: "snap_1", isCurrent: false };
	command.setSync(() => ({ ...shares, items: [], latest }));
	const { provider } = await pageOn(command);
	await vi.waitFor(() => expect(behind(provider)).toEqual([true, false]));
});

test("follow: C25 work that the latest run sends is pending, and says so", async () => {
	const command = await madeUpCommand();
	command.setSync((ids) => ({
		...shares,
		items: ids.map((id) => ({ kind: "event", id, state: "pending", reason: "for-latest-run" })),
	}));
	const { provider, review, work } = await pageOn(command);
	await work.mark(review, files.changed, digest);
	await vi.waitFor(() =>
		expect(provider.sync?.items.value).toMatchObject([
			{ state: "pending", reason: "The latest mergemap run sends this.", isElsewhere: false },
		]),
	);
});

test("follow: a command without a sync still gets a page that says the review moved on", async () => {
	const made = await madeUpReview();
	const command = await madeUpCommand(made);
	const { provider, review, work } = await pageOn(command);
	await aMoment();
	command.host.move("rev_1", await pushedOn(made));
	await expect(work.mark(review, files.changed, digest)).rejects.toThrow(movedText);
	await aMoment();
	expect(behind(provider)).toEqual([true, true]);
});

test("follow: a write that's refused for another reason doesn't say that the review moved on", async () => {
	const command = await madeUpCommand();
	command.setSync(() => ({ ...shares, items: [] }));
	const forward = command.fetchAs("user_1");
	const provider = liveReviews(async (url, init) =>
		init?.method === "POST" && url.endsWith("/events")
			? Response.json({ code: "conflict", message: "That ID is taken." }, { status: 409 })
			: forward(url, init),
	);
	const review = await provider.open("rev_1");
	await expect(provider.work.mark(review, files.changed, digest)).rejects.toThrow(NotSavedError);
	await vi.waitFor(() => expect(behind(provider)).toEqual([false, true]));
});

test("follow: the notices of a run show on the snapshot they're about, and on no other", async () => {
	const made = await madeUpReview();
	const command = await madeUpCommand(made);
	command.launch.citationProblems = ["A citation has no link."];
	const { provider } = await pageOn(command);
	const said = () => [provider.notices.value.length, provider.citationProblems?.value.length];
	await vi.waitFor(() => expect(said()).toEqual([1, 1]));
	command.host.move("rev_1", await pushedOn(made));
	await provider.open("rev_1");
	expect(said()).toEqual([0, 0]);
	await provider.open("rev_1", "cmp_1");
	expect(said()).toEqual([1, 1]);
});

test("follow: a draft of another comparison than the open one never shows", async () => {
	const command = await madeUpCommand();
	const { provider, review, work } = await pageOn(command);
	const anchor = await provider.anchor(review, files.changed);
	const forward = command.fetchAs("user_1");
	// The review moves on after the page read it, and before it reads the drafts.
	const drafts = [{ anchor: { ...anchor, comparisonId: "cmp_2" }, body: "Of the later one." }];
	const late = liveReviews(async (url, init) =>
		url.endsWith("/drafts") ? Response.json(drafts) : forward(url, init),
	);
	expect((await late.work.read(await late.open("rev_1"))).notes.drafts).toEqual([]);
	expect((await work.read(review)).notes.drafts).toEqual([]);
});

const shownGroup = { pattern: madeUpGroup(), reviewed: [], unreviewed: [] };

test("group: C5 undoing a group leaves the mark made by hand, here and on the next page", async () => {
	const command = await madeUpCommand(withGroups(await madeUpReview(), [madeUpGroup()]));
	const { review, work, provider } = await pageOn(command);
	expect(provider.marksGroups.value).toBe(true);
	await work.mark(review, files.changed, digest);
	const { result, marks } = await work.markGroup(review, madeUpGroup());
	expect(result).toMatchObject({ ok: true, isSending: false, inserted: [{ fileId: files.lost }] });
	expect(marks.filter(isActive)).toHaveLength(2);

	const next = await pageOn(command);
	expect((await next.work.read(next.review)).marks.filter(isActive)).toHaveLength(2);
	const undone = await next.work.undoGroup(next.review, result.ok ? result.batchId : "");
	expect(undone.result).toEqual({ ok: true, removed: 1, isSending: false });
	expect(undone.marks.filter(isActive).map(({ fileId }) => fileId)).toEqual([files.changed]);
});

test("group: C7 a group on a review that moved on marks nothing, and says that it's stale", async () => {
	const command = await madeUpCommand(withGroups(await madeUpReview(), [madeUpGroup()]));
	command.setSync(() => ({ isSharing: false, signInNeeded: false, items: [] }));
	const provider = liveReviews(command.fetchAs("user_1"));
	const { work } = await storesOn(provider);
	const marked = await work.markGroup(shownGroup);
	command.host.move("rev_1", movedOn(await madeUpReview()));
	expect(await work.undoGroup(marked?.ok ? marked.batchId : "")).toEqual({ ok: false });
	expect(await work.markGroup(shownGroup)).toMatchObject({ ok: false, reason: "stale-preview" });
	expect(work.marked.size).toBe(2);
	// Whoever shows the group says it, so there's no second message for it.
	expect(work.problem).toBeUndefined();
	await vi.waitFor(() => expect(provider.sync?.isBehind?.value).toBe(true));
});

test("group: C5 a group whose answer was lost is marked once, with the same operation", async () => {
	const command = await madeUpCommand(withGroups(await madeUpReview(), [madeUpGroup()]));
	const { review, work, provider, set } = await pageOn(command);
	set("lost");
	await expect(work.markGroup(review, madeUpGroup())).rejects.toBeInstanceOf(NotSavedError);
	expect(provider.problem.value).toBe(stopped);
	set("up");
	const { result } = await work.markGroup(review, madeUpGroup());
	expect(result).toMatchObject({ ok: true, inserted: [{}, {}] });
	expect(provider.problem.value).toBeUndefined();
	expect(await saved(command)).toHaveLength(1);
});
