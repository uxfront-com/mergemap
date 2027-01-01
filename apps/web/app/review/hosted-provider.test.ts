import "fake-indexeddb/auto";
import type { Fetch } from "@mergemap/api/client";
import { blobs, files, madeUpReview, movedOn, pushedOn } from "@mergemap/api/made-up-review";
import { isActive } from "@mergemap/review";
import { IDBFactory as MemoryFactory } from "fake-indexeddb";
import { createPinia } from "pinia";
import { expect, test, vi } from "vitest";
import { createApp } from "vue";

import { useFindingsStore } from "../stores/findings";
import { reviewProviderKey, useReviewStore } from "../stores/review";
import { useSyncStore } from "../stores/sync";
import { useWorkStore } from "../stores/work";
import { browserLock } from "./browser-store";
import { madeUpGroup, withGroups } from "./group-test-support";
import { hostedReviews } from "./hosted-provider";
import type { Message } from "./hosted-provider";
import { faults, madeUpService } from "./hosted-support";
import type { Fault } from "./hosted-support";
import type { Received } from "./live-support";
import {
	NotFoundError,
	NotSavedError,
	NoTextError,
	OtherRevisionError,
	RestrictedError,
	SignInNeededError,
} from "./provider";
import type { ReviewProvider } from "./provider";

type Service = Awaited<ReturnType<typeof madeUpService>>;

const digest = `sha256:${"5".repeat(64)}`;
const line = { side: "new", number: 2 } as const;
const gone = "There is no review “rev_1”.";
const isSend = ({ method, path }: Received): boolean =>
	method === "POST" && path.endsWith("/events");

/** A browser whose tabs share its database, its locks and its channel, as real ones do. */
function browserOn(service: Service, database: IDBFactory = new MemoryFactory()) {
	const lock = browserLock(undefined);
	const hearing = new Set<(message: Message) => void>();
	return {
		database,
		/** Says something to every tab, as another one would. */
		tell(message: Message) {
			for (const heard of hearing) {
				heard(message);
			}
		},
		/** A tab with nothing open yet. */
		tab(fetch: Fetch = service.fetch) {
			let hear: ((message: Message) => void) | undefined;
			const waking: Array<() => void> = [];
			const provider = hostedReviews({
				fetch,
				database: () => database,
				lock,
				signIn: { remember: () => {}, start: async () => {}, arrive: () => undefined },
				channel: {
					post(message) {
						for (const other of hearing) {
							if (other !== hear) {
								other(structuredClone(message));
							}
						}
					},
					listen(heard) {
						hear = heard;
						hearing.add(heard);
					},
				},
				onWake: (wake) => void waking.push(wake),
			});
			const { sync, account, work } = provider;
			if (sync === undefined || account === undefined) {
				throw new Error("A hosted provider has both.");
			}
			return {
				provider,
				sync,
				account,
				work,
				wake: () => {
					for (const wake of waking) {
						wake();
					}
				},
				states: () => (sync.items.value ?? []).map(({ state }) => state),
			};
		},
	};
}
/** Every text a browser's database holds. */
async function textsIn(database: IDBFactory): Promise<string> {
	const opened = database.open("mergemap");
	await new Promise((resolve) => {
		opened.addEventListener("success", resolve);
	});
	const kept: Array<unknown> = [];
	for (const table of opened.result.objectStoreNames) {
		const request = opened.result.transaction(table).objectStore(table).getAll();
		await new Promise((resolve) => {
			request.addEventListener("success", resolve);
		});
		kept.push(request.result);
	}
	opened.result.close();
	return JSON.stringify(kept);
}
const opened = async (service: Service, database?: IDBFactory) => {
	const browser = browserOn(service, database);
	const tab = browser.tab();
	return { browser, ...tab, review: await tab.provider.open("rev_1") };
};

test("C2 everything the reviewer did is there for a browser that holds nothing", async () => {
	const service = await madeUpService();
	const { provider, review, work, states } = await opened(service);
	const anchor = provider.anchor(review, files.changed, line);
	await work.mark(review, files.changed, digest);
	await work.mark(review, files.binary, digest);
	await work.unmark(review, files.binary);
	await work.addComment(review, { fileId: files.changed, line, anchor }, "Why 3?");
	const notes = await work.addComment(review, await anchor, "Gone.");
	const [kept, other] = notes.comments;
	await work.removeComment(review, other?.id ?? "");
	await work.removeComment(review, kept?.id ?? "");
	if (kept !== undefined) {
		await work.restoreComment(review, kept);
	}
	await work.decide(review, "approve", "Good.");
	await vi.waitFor(() => expect(states()).toEqual([]));

	const next = await opened(service);
	const { marks, notes: read } = await next.work.read(next.review);
	expect(marks.filter(isActive).map(({ fileId }) => fileId)).toEqual([files.changed]);
	expect(read).toMatchObject({
		comments: [{ id: kept?.id, body: "Why 3?", anchor: await anchor }],
		decision: { kind: "approve", body: "Good.", comparisonId: "cmp_1" },
	});
	expect((await next.provider.patch(next.review, files.changed)).content.kind).toBe("hunks");
	expect(service.received.every(({ path }) => path.startsWith("/api/v1/"))).toBe(true);
});

test("C3 work shows at once and pending, and only an answer makes it synced", async () => {
	const service = await madeUpService();
	const { review, work, states, wake } = await opened(service);
	service.failing((request) => (isSend(request) ? "down" : undefined));
	const marks = await work.mark(review, files.changed, digest);
	expect(marks.filter(isActive)).toHaveLength(1);
	expect((await work.decide(review, "approve", "")).decision?.kind).toBe("approve");
	expect(states()).toEqual(["pending", "pending"]);
	service.failing(undefined);
	wake();
	await vi.waitFor(() => expect(states()).toEqual([]));
	expect((await work.read(review)).notes.decision?.kind).toBe("approve");
	expect(await service.events()).toHaveLength(2);
});

test("C3 what was refused isn't shown as done, but a refused comment keeps its text", async () => {
	const service = await madeUpService();
	const { provider, review, work, states, sync } = await opened(service);
	service.failing((request) => (isSend(request) ? faults.refused : undefined));
	await work.mark(review, files.changed, digest);
	await work.addComment(review, await provider.anchor(review, files.changed), "Why 3?");
	await vi.waitFor(() => expect(states()).toEqual(["failed", "failed"]));
	const { marks, notes } = await work.read(review);
	expect(marks.filter(isActive)).toEqual([]);
	expect(notes.comments.map(({ body }) => body)).toEqual(["Why 3?"]);
	const [mark, comment] = sync.items.value ?? [];
	expect(mark).toMatchObject({
		reason: "Mergemap refused this. The file isn't in this review.",
		canRetry: true,
		canDiscard: true,
	});
	service.failing(undefined);
	await sync.retry?.(mark?.id ?? "");
	await sync.discard?.(comment?.id ?? "");
	await vi.waitFor(() => expect(states()).toEqual([]));
	expect((await work.read(review)).notes.comments).toEqual([]);
	expect(await service.events()).toHaveLength(1);
});

test("C3 a comment taken back before it was sent can be put back, and is sent once", async () => {
	const service = await madeUpService();
	const { provider, review, work, states, wake } = await opened(service);
	const anchor = await provider.anchor(review, files.changed);
	service.failing(() => "down");
	wake();
	await work.mark(review, files.changed, digest);
	const [comment] = (await work.addComment(review, anchor, "Why 3?")).comments;
	if (comment === undefined) {
		throw new Error("The comment doesn't show.");
	}
	expect((await work.removeComment(review, comment.id)).comments).toEqual([]);
	expect(states()).toEqual(["pending"]);
	expect((await work.restoreComment(review, comment)).comments).toMatchObject([
		{ id: comment.id, body: "Why 3?" },
	]);
	service.failing(undefined);
	wake();
	await vi.waitFor(async () => expect(await service.events()).toHaveLength(2), 8000);
}, 10_000);

test("C5 a draft needs no network, and a comment that couldn't be made leaves it", async () => {
	const service = await madeUpService();
	const { browser, provider, review, work } = await opened(service);
	service.failing(() => "down");
	const place = { fileId: files.changed, line };
	const anchor = provider.anchor(review, files.changed, line);
	anchor.catch(() => {});
	await work.keepDraft(review, { ...place, anchor }, "Half a thought");
	expect(provider.problem.value).toBeUndefined();
	await expect(work.addComment(review, { ...place, anchor }, "Half a thought")).rejects.toThrow(
		NotSavedError,
	);
	expect(provider.problem.value).toBe(
		"This wasn't saved. Mergemap can't be reached. Check your connection, then try again.",
	);
	service.failing(undefined);
	const next = browser.tab();
	const again = await next.provider.open("rev_1");
	const [draft] = (await next.work.read(again)).notes.drafts;
	expect(draft).toMatchObject({
		body: "Half a thought",
		anchor: { fileId: files.changed, target: { side: "new", startLine: 2 } },
	});
	// The draft's own place has no digest, so the comment gets the service's anchor.
	const { comments, drafts } = await next.work.addComment(
		again,
		draft?.anchor ?? (await next.provider.anchor(again, files.changed)),
		"A whole thought",
	);
	expect(comments[0]?.anchor).toEqual(await next.provider.anchor(again, files.changed, line));
	expect(drafts).toEqual([]);
});

test("C5 a draft of an earlier revision is in no editor of the new one, and isn't lost", async () => {
	const service = await madeUpService();
	const { browser, provider, review, work } = await opened(service);
	await work.keepDraft(review, await provider.anchor(review, files.changed), "Old thought");
	service.host.move("rev_1", movedOn(await madeUpReview()));
	const next = browser.tab();
	const moved = await next.provider.open("rev_1");
	expect((await next.work.read(moved)).notes.drafts).toEqual([]);
	const [old] = next.sync.oldDrafts?.value ?? [];
	expect(old).toMatchObject({ spot: { fileId: files.changed }, body: "Old thought" });
	await next.sync.discard?.(old?.id ?? "");
	expect(next.sync.oldDrafts?.value).toEqual([]);
	expect(await textsIn(browser.database)).not.toContain("Old thought");
});

test("C7 signing out removes the account's rows, in every tab, and leaves another's", async () => {
	const service = await madeUpService();
	const first = await opened(service);
	const { browser } = first;
	service.signIn("user_2");
	const theirs = browser.tab();
	const theirReview = await theirs.provider.open("rev_1");
	const anchor = await theirs.provider.anchor(theirReview, files.changed);
	await theirs.work.keepDraft(theirReview, anchor, "Theirs.");
	service.signIn("user_1");
	const second = browser.tab();
	const review = await second.provider.open("rev_1");
	await second.work.keepDraft(review, anchor, "Mine, a draft.");
	service.failing((request) => (isSend(request) ? "down" : undefined));
	await second.work.decide(review, "comment", "Mine, unsent.");
	await vi.waitFor(() => expect(second.account.viewer.value?.name).toBe("First Reviewer"));
	expect(await second.account.unsent()).toEqual([{ reviewId: "rev_1", count: 2 }]);
	service.failing(undefined);

	await second.account.signOut();
	const texts = await textsIn(browser.database);
	expect(texts).not.toContain("Mine");
	expect(texts).toContain("Theirs.");
	expect(second.account.viewer.value).toBeNull();
	expect(first.provider.lost?.value?.reviewId).toBe("rev_1");
	expect(second.provider.lost?.value?.reviewId).toBe("rev_1");
	expect(theirs.provider.lost?.value).toBeUndefined();
});

test("C7 a sign-out that fails removes nothing, and says so", async () => {
	const service = await madeUpService();
	const { browser, provider, account, review, work } = await opened(service);
	await work.keepDraft(review, await provider.anchor(review, files.changed), "Mine.");
	for (const fault of ["down", faults.unavailable] as const) {
		service.failing(() => fault);
		await expect(account.signOut()).rejects.toThrow("You're still signed in");
	}
	expect(await textsIn(browser.database)).toContain("Mine.");
	expect(provider.lost?.value).toBeUndefined();
});

test("C7 a review that was lost goes from every tab, with only this account's rows on it", async () => {
	const service = await madeUpService();
	const first = await opened(service);
	const { browser } = first;
	service.signIn("user_2");
	const theirs = browser.tab();
	const theirReview = await theirs.provider.open("rev_1");
	const anchor = await theirs.provider.anchor(theirReview, files.changed);
	await theirs.work.keepDraft(theirReview, anchor, "Theirs.");
	service.signIn("user_1");
	const second = browser.tab();
	const review = await second.provider.open("rev_1");
	await second.work.keepDraft(review, anchor, "Mine.");

	service.revoke("user_1");
	await second.work.decide(review, "approve", "Mine too.");
	await vi.waitFor(() =>
		expect(second.provider.lost?.value).toEqual({ reviewId: "rev_1", message: gone }),
	);
	expect(first.provider.lost?.value).toEqual({ reviewId: "rev_1", message: gone });
	await vi.waitFor(async () => expect(await textsIn(browser.database)).not.toContain("Mine"));
	expect(await textsIn(browser.database)).toContain("Theirs.");
	expect(second.sync.items.value).toEqual([]);
	await expect(second.work.read(review)).rejects.toThrow(gone);
	expect(await service.events()).toEqual([]);
});

test("C7 a review that can't be opened any more leaves no row behind", async () => {
	const service = await madeUpService();
	const { browser, provider, review, work } = await opened(service);
	await work.keepDraft(review, await provider.anchor(review, files.changed), "Mine.");
	service.revoke("user_1");
	await expect(browser.tab().provider.open("rev_1")).rejects.toThrow(NotFoundError);
	expect(await textsIn(browser.database)).not.toContain("Mine.");
});

test("C7 a file that isn't there asks about the review before anything goes", async () => {
	const service = await madeUpService();
	const { provider, review } = await opened(service);
	await expect(provider.patch(review, "file_9")).rejects.toThrow(NotFoundError);
	expect(provider.lost?.value).toBeUndefined();
	service.revoke("user_1");
	await expect(provider.patch(review, files.changed)).rejects.toThrow(NotFoundError);
	expect(provider.lost?.value?.message).toBe(gone);
});

test("C7 no failure but a 404 of the review removes anything", async () => {
	const service = await madeUpService();
	const { browser, provider, review, work, wake, sync } = await opened(service);
	await work.keepDraft(review, await provider.anchor(review, files.changed), "Mine.");
	const notOurs: Fault = {
		status: 404,
		error: { code: "internal_error", message: "No route." },
	};
	const { unavailable, tooMany, noSession } = faults;
	const failures: Array<Fault> = ["down", unavailable, tooMany, notOurs, noSession];
	for (const fault of failures) {
		service.failing(() => fault);
		await expect(browser.tab().provider.open("rev_1")).rejects.toThrow();
		await expect(provider.patch(review, files.changed)).rejects.toThrow();
		wake();
	}
	expect(sync.signInNeeded.value).toBe(true);
	expect(provider.lost?.value).toBeUndefined();
	expect(await textsIn(browser.database)).toContain("Mine.");
});

test("C7 another account's session deletes nothing of the first one's", async () => {
	const service = await madeUpService();
	const { browser, provider, review, work, sync } = await opened(service);
	await work.keepDraft(review, await provider.anchor(review, files.changed), "Mine.");
	service.revoke("user_2");
	service.signIn("user_2");
	await expect(provider.patch(review, files.changed)).rejects.toThrow();
	expect(sync.signInNeeded.value).toBe(true);
	expect(provider.lost?.value).toBeUndefined();
	expect(await textsIn(browser.database)).toContain("Mine.");
});

test("C10 the page says that the review moved on, and keeps showing what it has", async () => {
	const service = await madeUpService();
	const { provider, review, work, states, wake, sync } = await opened(service);
	service.host.move("rev_1", movedOn(await madeUpReview()));
	await work.addComment(
		review,
		{
			fileId: files.changed,
			anchor: provider.anchor(review, files.changed),
		},
		"On the old code.",
	);
	await vi.waitFor(() => expect(states()).toEqual(["failed"]));
	expect(sync.items.value?.[0]).toMatchObject({
		reason: expect.stringContaining("moved to another revision"),
		canRetry: false,
		canDiscard: true,
		isElsewhere: false,
	});
	expect(sync.isBehind?.value).toBe(true);
	expect((await work.read(review)).notes.comments.map(({ body }) => body)).toEqual([
		"On the old code.",
	]);
	const again = await provider.open("rev_1");
	expect(sync.items.value?.[0]?.isElsewhere).toBe(true);
	expect((await work.read(again)).notes.comments).toEqual([]);
	wake();
	expect(await service.events()).toEqual([]);
});

test("C11 with no session, opening a review says to sign in", async () => {
	const service = await madeUpService();
	service.signIn(undefined);
	await expect(browserOn(service).tab().provider.open("rev_1")).rejects.toThrow(SignInNeededError);
});

test("C12 each failure to open says what it is", async () => {
	const service = await madeUpService();
	const { provider } = browserOn(service).tab();
	for (const [fault, message] of [
		["down", "Mergemap can't be reached. Check your connection, then try again."],
		[faults.unavailable, "GitHub can't be reached right now."],
		[faults.tooMany, "Mergemap got too many requests. Wait 30 seconds, then try again."],
	] as const) {
		service.failing(() => fault);
		await expect(provider.open("rev_1")).rejects.toThrow(message);
	}
	service.failing(undefined);
	await expect(provider.open("rev_1", "cmp_0")).rejects.toThrow(OtherRevisionError);
	await expect(provider.open("rev_9")).rejects.toThrow("There is no review “rev_9”.");
});

test("C5 a service that doesn't say whose review it is has nowhere to keep work under", async () => {
	const { provider } = browserOn(await madeUpService(undefined, { binding: undefined })).tab();
	await expect(provider.open("rev_1")).rejects.toThrow("it has to be updated first");
});

test("C4 a file the viewer may not read is restricted, and not missing", async () => {
	const service = await madeUpService();
	const { provider, review } = await opened(service);
	service.failing(() => ({
		status: 403,
		error: { code: "unavailable", reason: "restricted", message: "You may not read this file." },
	}));
	await expect(provider.patch(review, files.changed)).rejects.toThrow(RestrictedError);
});

test("lines the viewer may not read are restricted, and not missing", async () => {
	const service = await madeUpService();
	const { provider, review } = await opened(service);
	const range = { side: "old", startLine: 2, endLine: 2 } as const;
	expect((await provider.lines(review, files.changed, range)).lines).toEqual([
		"export const retries = 2;\n",
	]);
	await expect(provider.lines(review, files.binary, range)).rejects.toThrow(NoTextError);
	service.failing(() => ({
		status: 403,
		error: { code: "unavailable", reason: "restricted", message: "You may not read this file." },
	}));
	await expect(provider.lines(review, files.changed, range)).rejects.toThrow(RestrictedError);
});

test("a finding resolved with no connection is pending, and on the service once after it", async () => {
	const service = await madeUpService();
	const { browser, review, work, states } = await opened(service);
	const statusOf = async (tab: ReturnType<typeof browser.tab>) => {
		const { notes } = await tab.work.read(await tab.provider.open("rev_1"));
		return notes.resolvedFindings?.map(({ evidenceId }) => evidenceId);
	};
	service.failing((request) => (isSend(request) ? "down" : undefined));
	expect((await work.setResolved(review, "ev_1", true)).resolvedFindings).toHaveLength(1);
	expect(states()).toEqual(["pending"]);
	// Another page of this browser has it too.
	const next = browser.tab();
	expect(await statusOf(next)).toEqual(["ev_1"]);
	expect(next.states()).toEqual(["pending"]);
	service.failing(undefined);
	next.wake();
	await vi.waitFor(() => expect(next.states()).toEqual([]));
	expect((await service.events()).map(({ action }) => action)).toEqual([
		{ kind: "resolve-finding", evidenceId: "ev_1" },
	]);
	expect(await statusOf((await opened(service)).browser.tab())).toEqual(["ev_1"]);

	expect((await next.work.setResolved(review, "ev_1", false)).resolvedFindings).toEqual([]);
	await vi.waitFor(() => expect(next.states()).toEqual([]));
	expect((await service.events()).at(-1)?.action).toEqual({
		kind: "reopen-finding",
		evidenceId: "ev_1",
	});
	expect(await statusOf((await opened(service)).browser.tab())).toEqual([]);
});

test("C9 an acknowledgment that comes while the review is read isn't lost from the page", async () => {
	const service = await madeUpService();
	const { browser, review, work, states } = await opened(service);
	const path = "/api/v1/reviews/rev_1";
	const held = Promise.withResolvers<void>();
	const slow = browser.tab(async (url, init) => {
		const answer = await service.fetch(url, init);
		if (url === path) {
			await held.promise;
		}
		return answer;
	});
	service.received.length = 0;
	const opening = slow.provider.open("rev_1");
	await vi.waitFor(() => expect(service.received.map((request) => request.path)).toContain(path));
	await work.decide(review, "approve", "");
	await vi.waitFor(() => expect(states()).toEqual([]));
	held.resolve();
	const again = await opening;
	expect(slow.states()).toEqual([]);
	expect((await slow.work.read(again)).notes.decision?.kind).toBe("approve");
});

/** The stores of a page, with the review open. */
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

test("a finding is open again on the page when the service refuses to resolve it", async () => {
	const service = await madeUpService();
	const { provider } = browserOn(service).tab();
	const { findings, sync } = await storesOn(provider);
	await vi.waitFor(() => expect(findings.isRead).toBe(true));
	service.failing((request) => (isSend(request) ? faults.refused : undefined));
	await findings.setResolved("ev_1", true);
	expect([...findings.resolved]).toEqual(["ev_1"]);
	await vi.waitFor(() => expect(sync.ofFinding("ev_1", false)?.state).toBe("failed"));
	expect(sync.ofFinding("ev_2", false)).toBeUndefined();
	await vi.waitFor(() => expect([...findings.resolved]).toEqual([]));
	service.failing(undefined);
	await sync.retry(sync.ofFinding("ev_1", false)?.item?.id ?? "");
	await vi.waitFor(() => expect(sync.ofFinding("ev_1", true)).toEqual({ state: "synced" }));
	await vi.waitFor(() => expect([...findings.resolved]).toEqual(["ev_1"]));
	expect(sync.ofFinding("ev_2", false)).toBeUndefined();
});

test("C3 the page takes a mark off again when the service refuses it", async () => {
	const service = await madeUpService();
	const { provider, sync } = browserOn(service).tab();
	const { work } = await storesOn(provider);
	service.failing((request) => (isSend(request) ? faults.refused : undefined));
	expect(await work.toggleMark(files.changed)).toBe(true);
	await vi.waitFor(() => expect(sync.items.value).toMatchObject([{ state: "failed" }]));
	await vi.waitFor(() => expect([...work.marked]).toEqual([]));
});

test("C7 a text that couldn't be saved goes too, once its review is lost", async () => {
	const service = await madeUpService();
	const { provider } = browserOn(service).tab();
	const { reviews, work } = await storesOn({
		...provider,
		work: { ...provider.work, keepDraft: () => Promise.reject(new NotSavedError("Not saved.")) },
	});
	const anchor = provider.anchor(await provider.open("rev_1"), files.changed, line);
	expect(await work.keepDraft({ fileId: files.changed, line, anchor }, "Mine.")).toBe(false);
	expect(work.unsaved).toMatchObject([{ body: "Mine." }]);
	service.revoke("user_1");
	expect(await work.toggleMark(files.changed)).toBe(true);
	await vi.waitFor(() => expect(reviews.state).toEqual({ status: "not-found", message: gone }));
	// The next account in this browser may read the review, and not what the first one wrote.
	service.signIn("user_2");
	await reviews.open("rev_1");
	expect(reviews.state.status).toBe("ready");
	expect(work.unsaved).toEqual([]);
});

/** A page on two reviews, where the answer for the first one comes when a test lets it. */
async function twoReviews() {
	const one = await madeUpService();
	const two = await madeUpService(await madeUpReview("rev_2"));
	const { promise: held, resolve: release } = Promise.withResolvers<void>();
	const tab = browserOn(one).tab(async (url, init) => {
		if (url === "/api/v1/reviews/rev_1") {
			await held;
		}
		return (url.includes("rev_2") ? two : one).fetch(url, init);
	});
	return { ...tab, one, two, release };
}

test("C3 a late answer for another review leaves the open one's states alone", async () => {
	const { provider, work, states, sync, two, release } = await twoReviews();
	two.failing((request) => (isSend(request) ? "down" : undefined));
	const late = provider.open("rev_1");
	const review = await provider.open("rev_2");
	await work.mark(review, files.changed, digest);
	await vi.waitFor(() => expect(states()).toEqual(["pending"]));
	release();
	expect((await late).id).toBe("rev_1");
	expect(states()).toEqual(["pending"]);
	const [item] = sync.items.value ?? [];
	two.failing((request) => (isSend(request) ? faults.refused : undefined));
	await provider.open("rev_2");
	await vi.waitFor(() => expect(states()).toEqual(["failed"]));
	await sync.discard?.(item?.id ?? "");
	await vi.waitFor(() => expect(states()).toEqual([]));
});

test("C10 what failed on an earlier revision doesn't show as failed on this one", async () => {
	const service = await madeUpService();
	const browser = browserOn(service);
	const first = browser.tab();
	const review = await first.provider.open("rev_1");
	service.failing((request) => (isSend(request) ? "down" : undefined));
	await first.work.mark(review, files.changed, digest);
	await first.work.decide(review, "approve", "On the old code.");
	service.host.move("rev_1", movedOn(await madeUpReview()));
	service.failing(undefined);
	const { sync } = await storesOn(browser.tab().provider);
	await vi.waitFor(() =>
		expect(sync.items).toMatchObject([
			{ state: "failed", isElsewhere: true },
			{ state: "failed", isElsewhere: true },
		]),
	);
	expect(sync.ofDecision(false)).toBeUndefined();
	expect(sync.ofMark(files.changed, false)).toBeUndefined();
	expect(sync.ofMark(files.changed, true)).toEqual({ state: "synced" });
});

test("C12 an answer that isn't a review says so in a sentence", async () => {
	for (const body of [null, {}, [], "no", { manifest: {} }]) {
		const service = await madeUpService();
		const { provider } = browserOn(service).tab((url, init) =>
			url.endsWith("/rev_1") ? Response.json(body) : service.fetch(url, init),
		);
		await expect(provider.open("rev_1")).rejects.toThrow(
			"The service gave an answer this page can't read. Try again in a moment.",
		);
	}
});

test("C3 a problem with saving goes once something is saved", async () => {
	const service = await madeUpService();
	const { provider, review, work } = await opened(service);
	service.failing(({ path }) => (path.includes("/anchor") ? "down" : undefined));
	const place = { fileId: files.changed, line, anchor: Promise.reject(new Error("No answer.")) };
	await expect(work.addComment(review, place, "Why 3?")).rejects.toBeInstanceOf(NotSavedError);
	expect(provider.problem.value).toContain("This wasn't saved.");
	await work.mark(review, files.changed, digest);
	expect(provider.problem.value).toBeUndefined();
});

test("C8 a review that's opened again sends what waits once, from its new queue only", async () => {
	const service = await madeUpService();
	const { provider, review, work, states } = await opened(service);
	service.failing((request) => (isSend(request) ? "down" : undefined));
	await work.mark(review, files.changed, digest);
	await vi.waitFor(() => expect(states()).toEqual(["pending"]));
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		await provider.open("rev_1");
		service.received.length = 0;
		await vi.advanceTimersByTimeAsync(5100);
		await vi.waitFor(() => expect(service.received.some(isSend)).toBe(true));
		await vi.advanceTimersByTimeAsync(0);
		expect(service.received.filter(isSend)).toHaveLength(1);
	} finally {
		vi.useRealTimers();
	}
});

test("C7 a review lost while its unsent work is read shows none of it", async () => {
	const service = await madeUpService();
	const { browser, review, work, sync, states } = await opened(service);
	service.failing((request) => (isSend(request) ? "down" : undefined));
	await work.decide(review, "approve", "Mine.");
	await vi.waitFor(() => expect(states()).toEqual(["pending"]));
	const about = { accountId: "user_1", reviewId: "rev_1" };
	browser.tell({ kind: "changed", ...about });
	browser.tell({ kind: "lost", ...about });
	await textsIn(browser.database);
	expect(sync.items.value).toEqual([]);
});

/** A tab on a review that was pushed to once, after some work on its first comparison. */
async function pushedTo() {
	const service = await madeUpService();
	const first = await opened(service);
	await first.work.mark(first.review, files.changed, digest);
	await vi.waitFor(async () => expect(await service.events()).toHaveLength(1));
	service.host.move("rev_1", await pushedOn(await madeUpReview()));
	return { service, ...first };
}

test("C5 an earlier comparison shows its own work, and the queue stays the latest one's", async () => {
	const { service, browser } = await pushedTo();
	const { provider, work, sync, states } = browser.tab();
	const latest = await provider.open("rev_1");
	service.failing(({ method }) => (method === "POST" ? "down" : undefined));
	await work.mark(latest, files.changed, digest);
	await work.keepDraft(latest, await provider.anchor(latest, files.changed), "Half a th");
	expect(states()).toEqual(["pending"]);

	const earlier = await provider.open("rev_1", "cmp_1");
	expect(earlier.history?.inLatest).toMatchObject({ [files.changed]: files.changed });
	expect((await work.read(earlier)).marks.map(({ comparisonId }) => comparisonId)).toEqual([
		"cmp_1",
	]);
	expect((await work.read(earlier)).notes.drafts).toEqual([]);
	// No other place shows the latest one's unsent work now.
	expect(sync.items.value).toMatchObject([{ state: "pending", isElsewhere: true }]);
	expect(sync.oldDrafts?.value.map(({ body }) => body)).toEqual(["Half a th"]);
	expect(sync.isBehind?.value).toBe(false);

	const since = await provider.open("rev_1", "cmp_2", "cmp_1");
	expect(since.manifest.files.map(({ newBlob }) => newBlob)).toContain(blobs.changedLater);
	expect((await work.read(since)).marks).toEqual([]);
	const edited = since.manifest.files.find(({ newPath }) => newPath === "src/changed.ts");
	expect((await provider.patch(since, edited?.fileId ?? "")).comparisonId).toBe(
		since.manifest.comparison.id,
	);

	service.failing(undefined);
	const back = await provider.open("rev_1", "cmp_2");
	await vi.waitFor(async () => expect(await service.events()).toHaveLength(2));
	expect((await service.events())[1]).toMatchObject({ comparisonId: "cmp_2" });
	await vi.waitFor(() => expect(states()).toEqual([]));
	expect((await work.read(back)).marks.map(({ comparisonId }) => comparisonId)).toEqual(["cmp_2"]);
});

test("C5 a page that starts on an earlier comparison still sends what waits on the latest", async () => {
	const { service, browser } = await pushedTo();
	const before = browser.tab();
	const latest = await before.provider.open("rev_1");
	service.failing(({ method }) => (method === "POST" ? "down" : undefined));
	await before.work.mark(latest, files.changed, digest);
	await vi.waitFor(() => expect(service.received.filter(isSend)).toHaveLength(2));
	service.failing(undefined);

	const { provider, sync, work } = browserOn(service, browser.database).tab();
	const earlier = await provider.open("rev_1", "cmp_1");
	await vi.waitFor(async () => expect(await service.events()).toHaveLength(2));
	expect((await service.events())[1]).toMatchObject({ comparisonId: "cmp_2" });
	await vi.waitFor(() => expect(sync.items.value).toEqual([]));
	expect(sync.isBehind?.value).toBe(false);
	expect((await work.read(earlier)).marks.map(({ comparisonId }) => comparisonId)).toEqual([
		"cmp_1",
	]);
});

test("C5 the page is behind only once the review moves past the latest it knows", async () => {
	const { service, browser } = await pushedTo();
	const { provider, sync } = browser.tab();
	await provider.open("rev_1", "cmp_1");
	expect(sync.isBehind?.value).toBe(false);
	const pushed = await pushedOn(await madeUpReview());
	const comparison = { ...pushed.comparison, id: "cmp_3", head: "e".repeat(40) };
	const again = { ...pushed, snapshotId: "snap_3", comparison };
	service.host.move("rev_1", again);

	await provider.open("rev_1", "cmp_1");
	expect(sync.isBehind?.value).toBe(true);
	await provider.open("rev_1");
	expect(sync.isBehind?.value).toBe(false);
});

test("C3 a comparison the review doesn't have keeps the unsent work", async () => {
	const { service, browser } = await pushedTo();
	const { provider, work, states } = browser.tab();
	const latest = await provider.open("rev_1");
	service.failing(({ method }) => (method === "POST" ? "down" : undefined));
	await work.mark(latest, files.changed, digest);

	for (const asked of [provider.open("rev_1", "cmp_9"), provider.open("rev_1", "cmp_2", "cmp_9")]) {
		await expect(asked).rejects.toBeInstanceOf(OtherRevisionError);
		await expect(asked).rejects.toThrow("This review has no comparison “cmp_9”.");
	}
	service.host.lose("rev_1", "snap_1");
	const lost = provider.open("rev_1", "cmp_1");
	await expect(lost).rejects.toBeInstanceOf(OtherRevisionError);
	await expect(lost).rejects.toThrow("can't be read any more");

	await provider.open("rev_1");
	expect(states()).toEqual(["pending"]);
});

test("C3 an older service, which answers the latest whatever it's asked, is never taken at its word", async () => {
	const service = await madeUpService(undefined, { history: undefined });
	const older = ((url, init) => service.fetch(url.replace(/\?.*/, ""), init)) satisfies Fetch;
	const { provider } = browserOn(service).tab(older);
	expect((await provider.open("rev_1", "cmp_1")).manifest.comparison.id).toBe("cmp_1");
	for (const [asked, message] of [
		[provider.open("rev_1", "cmp_0"), "“cmp_0”"],
		[provider.open("rev_1", "cmp_1", "cmp_0"), "“cmp_0”"],
		[provider.open("rev_1", undefined, "cmp_0"), "“cmp_0”"],
	] as const) {
		await expect(asked).rejects.toBeInstanceOf(OtherRevisionError);
		await expect(asked).rejects.toThrow(message);
	}
});

/** A hosted review with a group of two files, opened in a tab, with its stores. */
async function onGroup({ said }: { said: unknown } = { said: true }) {
	const patterns = [madeUpGroup()];
	const service = await madeUpService(withGroups(await madeUpReview(), patterns));
	service.sayMarksGroups(said);
	const browser = browserOn(service);
	const tab = browser.tab();
	const stores = await storesOn(tab.provider);
	return { patterns, service, browser, tab, ...stores };
}
const shownGroup = { pattern: madeUpGroup(), reviewed: [], unreviewed: [] };

test.each([
	[true, true],
	[false, false],
	[undefined, false],
	["true", false],
	[1, false],
])("group: C16 a service that answers %j takes the marks of groups: %s", async (said, isTaken) => {
	const { work, service } = await onGroup({ said });
	await vi.waitFor(() =>
		expect(service.received.some(({ path }) => path === "/api/v1/me")).toBe(true),
	);
	await new Promise((resolve) => {
		setTimeout(resolve, 20);
	});
	expect(work.marksGroups).toBe(isTaken);
});

test("group: C13 a group shows as marked and pending, and as shared once the service has it", async () => {
	const { service, tab, work, sync } = await onGroup();
	await work.mark(files.lost);
	await vi.waitFor(() => expect(tab.states()).toEqual([]));
	service.failing((request) => (isSend(request) ? "down" : undefined));
	const marked = await work.markGroup(shownGroup);
	// The file marked by hand stays out of the batch.
	expect(marked).toMatchObject({
		ok: true,
		isSending: true,
		inserted: [{ fileId: files.changed }],
	});
	const batchId = marked?.ok ? marked.batchId : "";
	expect(work.marked).toEqual(new Set([files.changed, files.lost]));
	expect(sync.ofBatch(batchId, true)?.state).toBe("pending");
	expect(sync.ofMark(files.changed, true)?.state).toBe("pending");
	expect(sync.ofMark(files.lost, true)).toEqual({ state: "synced" });

	service.failing(undefined);
	tab.wake();
	await vi.waitFor(() => expect(sync.ofBatch(batchId, true)).toEqual({ state: "synced" }));
	expect(work.marked).toEqual(new Set([files.changed, files.lost]));

	const undone = await work.undoGroup(batchId);
	expect(undone).toEqual({ ok: true, removed: 1, isSending: true });
	expect(work.marked).toEqual(new Set([files.lost]));
	await vi.waitFor(() => expect(tab.states()).toEqual([]));
	expect((await service.events()).map(({ action }) => action.kind)).toEqual([
		"mark-file",
		"mark-group",
		"undo-group",
	]);
	expect(work.marked).toEqual(new Set([files.lost]));
});

test("group: C7 a group that changed loses its marks, and says so with no way to try again", async () => {
	const { patterns, tab, work, sync } = await onGroup();
	patterns.splice(0, 1, madeUpGroup("cmp_1", "7"));
	await work.markGroup(shownGroup);
	await vi.waitFor(() => expect(tab.states()).toEqual(["failed"]));
	await vi.waitFor(() => expect(work.marked.size).toBe(0));
	const [item] = sync.failuresOf(madeUpGroup());
	expect(item).toMatchObject({
		reason: "This group changed before Mergemap had your marks, so none of its files were marked.",
		isGroupChanged: true,
		canRetry: false,
		canDiscard: true,
	});
	// It's the failure of the group as it was, and not of the one that took its place.
	expect(sync.failuresOf(madeUpGroup("cmp_1", "7"))).toEqual([]);
	await sync.discard(item?.id ?? "");
	await vi.waitFor(() => expect(tab.states()).toEqual([]));
});

test("group: C7 a group refused for another reason keeps the service's words and can be tried again", async () => {
	const { service, tab, work, sync } = await onGroup();
	service.failing((request) => (isSend(request) ? faults.refused : undefined));
	await work.markGroup(shownGroup);
	await vi.waitFor(() => expect(tab.states()).toEqual(["failed"]));
	const [item] = sync.failuresOf(madeUpGroup());
	expect(item).toMatchObject({
		reason: "Mergemap refused this. The file isn't in this review.",
		canRetry: true,
		canDiscard: true,
	});
	expect(item?.isGroupChanged).toBeUndefined();
	service.failing(undefined);
	await sync.retry(item?.id ?? "");
	await vi.waitFor(() => expect(tab.states()).toEqual([]));
	await vi.waitFor(() => expect(work.marked.size).toBe(2));
});

test("group: C13 an undo that fails gives the marks back, and stays at the group", async () => {
	const { service, tab, work, sync } = await onGroup();
	const marked = await work.markGroup(shownGroup);
	const batchId = marked?.ok ? marked.batchId : "";
	await vi.waitFor(() => expect(tab.states()).toEqual([]));
	service.failing((request) => (isSend(request) ? faults.refused : undefined));
	await work.undoGroup(batchId);
	await vi.waitFor(() => expect(sync.ofBatch(batchId, true)?.state).toBe("failed"));
	await vi.waitFor(() => expect(work.marked.size).toBe(2));
	expect(sync.ofBatch(batchId, true)?.item?.canRetry).toBe(true);
	// A file of it says the same, and leaves what can be done to the group.
	expect(sync.ofMark(files.changed, true)).toMatchObject({ state: "failed" });
	expect(sync.ofMark(files.changed, true)?.item).toBeUndefined();
});

test("group: C13 a group marked in one tab shows in the other, and after a reload", async () => {
	const { service, browser, work } = await onGroup();
	const other = await storesOn(browser.tab().provider);
	await work.markGroup(shownGroup);
	await vi.waitFor(() => expect(other.work.marked.size).toBe(2));
	await vi.waitFor(async () => expect(await service.events()).toHaveLength(1));
	const next = await storesOn(browser.tab().provider);
	expect(next.work.marked.size).toBe(2);
});

test("earlier: a service that doesn't say leaves the page as it was, and a failure is one", async () => {
	const service = await madeUpService();
	const { provider } = browserOn(service).tab();
	const review = await provider.open("rev_1");
	const answers = (answer: Fault) =>
		service.failing(({ path }) => (path.endsWith("/earlier") ? answer : undefined));
	expect(await provider.earlier?.(review)).toMatchObject({ comparisonId: "cmp_1", reopened: [] });
	answers({ status: 404, error: { code: "not_found", message: "Nothing was found here." } });
	expect(await provider.earlier?.(review)).toBeUndefined();
	answers(faults.unavailable);
	await expect(provider.earlier?.(review)).rejects.toThrow();
});
