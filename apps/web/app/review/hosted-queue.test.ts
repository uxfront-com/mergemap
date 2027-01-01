import "fake-indexeddb/auto";
import { reviewClient } from "@mergemap/api/client";
import { files, madeUpReview, movedOn } from "@mergemap/api/made-up-review";
import type { ReviewAction } from "@mergemap/contracts";
import { IDBFactory as MemoryFactory } from "fake-indexeddb";
import { afterEach, expect, test, vi } from "vitest";

import { browserLock } from "./browser-store";
import type { Lock } from "./browser-store";
import { madeUpGroup, markOf, withGroups } from "./group-test-support";
import { reviewQueue } from "./hosted-queue";
import type { ReviewQueue } from "./hosted-queue";
import { hostedStore } from "./hosted-store";
import { faults, madeUpService } from "./hosted-support";
import type { Fault } from "./hosted-support";

type Service = Awaited<ReturnType<typeof madeUpService>>;

const owner = {
	accountId: "user_1",
	workspaceId: "ws_1",
	projectId: "prj_1",
	reviewId: "rev_1",
};
const at = { snapshotId: "snap_1", comparisonId: "cmp_1" };
const approve: ReviewAction = { kind: "decide", decision: "approve", body: "" };
const commentOf = (commentId: string, body = "Why 3?"): ReviewAction => ({
	kind: "add-comment",
	commentId,
	body,
	anchor: {
		comparisonId: "cmp_1",
		fileId: files.changed,
		blob: "91294274ca8cee7b91f8175272f6387da23bf54f",
		state: "current",
		target: { kind: "file" },
	},
});

const isSend = ({ method, path }: { method: string; path: string }): boolean =>
	method === "POST" && path.endsWith("/events");
const isRead = ({ path }: { path: string }): boolean => path === "/api/v1/reviews/rev_1";
const onSends = (fault: Fault) => (request: { method: string; path: string }) =>
	isSend(request) ? fault : undefined;

/** Every queue a test started, so none sends after it. */
const queues: Array<ReviewQueue> = [];
afterEach(() => {
	for (const queue of queues.splice(0)) {
		queue.stop();
	}
	vi.useRealTimers();
});

/** One tab's queue on the service, over what the browser keeps. */
async function tabOn(service: Service, factory: IDBFactory, lock: Lock = browserLock(undefined)) {
	const client = reviewClient(service.fetch);
	const store = hostedStore(() => factory);
	const seen = { settled: new Array<string>(), signIn: new Array<boolean>(), gone: 0 };
	const queue = reviewQueue({
		client,
		store,
		lock,
		owner,
		answer: await client.review("rev_1"),
		events: {
			changed: () => {},
			settled: async ({ operationId }) => void seen.settled.push(operationId),
			answered: () => {},
			signIn: (isNeeded) => void seen.signIn.push(isNeeded),
			gone: async () => void (seen.gone += 1),
		},
	});
	queues.push(queue);
	const rows = () => store.actions(owner);
	return {
		queue,
		seen,
		rows,
		/** Waits until the rows are these, by their state. */
		until: (states: Array<string>) =>
			vi.waitFor(async () =>
				expect((await rows()).map(({ failure }) => failure?.kind ?? "pending")).toEqual(states),
			),
	};
}
const sendsOf = (service: Service) => service.received.filter(isSend);
const operationsOf = async (service: Service) =>
	(await service.events()).map(({ operationId }) => operationId);

test("C3 an action stays until the service acknowledges it, and settles once", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(onSends("down"));
	await tab.queue.add(at, "op_1", approve);
	await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
	expect(tab.seen.settled).toEqual([]);
	await tab.until(["pending"]);
	service.failing(undefined);
	tab.queue.wake();
	await tab.until([]);
	expect(tab.seen.settled).toEqual(["op_1"]);
	expect(await operationsOf(service)).toEqual(["op_1"]);
});

test("C3 a refused action waits with the service's reason, and the ones after it go on", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(({ body }) =>
		JSON.stringify(body ?? "").includes("op_1") ? faults.refused : undefined,
	);
	await tab.queue.add(at, "op_1", approve);
	await tab.queue.add(at, "op_2", { ...approve, body: "Again." });
	await tab.until(["refused"]);
	expect((await tab.rows())[0]?.failure?.message).toBe("The file isn't in this review.");
	expect(await operationsOf(service)).toEqual(["op_2"]);
	service.failing(undefined);
	await tab.queue.retry("op_1");
	await tab.until([]);
	expect(await operationsOf(service)).toEqual(["op_2", "op_1"]);
});

test("C3 an answer that acknowledges nothing isn't taken as one", async () => {
	const service = await madeUpService();
	const tab = await tabOn(
		{
			...service,
			fetch: async (url, init) =>
				init?.method === "POST" ? Response.json({ hello: "hotel" }) : service.fetch(url, init),
		},
		new MemoryFactory(),
	);
	await tab.queue.add(at, "op_1", approve);
	await vi.waitFor(async () => expect((await tab.rows())[0]?.isSent).toBe(true));
	await tab.until(["pending"]);
	expect(tab.seen.settled).toEqual([]);
});

test("C3 what was done to a comment that was refused waits for it, and goes with it", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(onSends("down"));
	await tab.queue.add(at, "c_1", commentOf("c_1"));
	await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
	await tab.queue.removeComment(at, "op_2", "c_1");
	await tab.until(["pending", "pending"]);
	service.failing(onSends(faults.refused));
	tab.queue.wake();
	await tab.until(["refused", "pending"]);
	expect(sendsOf(service)).toHaveLength(2);
	await tab.queue.discard("c_1");
	await tab.until([]);
});

test("C3 a comment that was never sent is taken back with no request", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.signIn(undefined);
	tab.queue.wake();
	await tab.queue.add(at, "c_1", commentOf("c_1"));
	await vi.waitFor(() => expect(tab.seen.signIn).toContain(true));
	await tab.queue.removeComment(at, "op_2", "c_1");
	await tab.until([]);
	service.signIn("user_1");
	tab.queue.wake();
	expect(sendsOf(service)).toEqual([]);
});

/** A review with an action that couldn't be sent, and the page that opens next. */
async function heldBack() {
	const service = await madeUpService();
	const factory = new MemoryFactory();
	const first = await tabOn(service, factory);
	service.failing(onSends("down"));
	await first.queue.add(at, "op_1", approve);
	await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
	await first.until(["pending"]);
	service.failing(undefined);
	service.received.length = 0;
	return { service, factory, tab: first };
}

test("C8 the session is checked first: signed out, nothing is sent", async () => {
	const { service, tab } = await heldBack();
	service.signIn(undefined);
	tab.queue.wake();
	await vi.waitFor(() => expect(tab.seen.signIn.at(-1)).toBe(true));
	expect(sendsOf(service)).toEqual([]);
	await tab.until(["pending"]);
	service.signIn("user_1");
	tab.queue.wake();
	await tab.until([]);
	expect(tab.seen.signIn.at(-1)).toBe(false);
	expect(await operationsOf(service)).toEqual(["op_1"]);
});

test("C8 the session is checked first: nothing is sent as another account", async () => {
	const { service, tab } = await heldBack();
	service.signIn("user_2");
	tab.queue.wake();
	await vi.waitFor(() => expect(tab.seen.signIn.at(-1)).toBe(true));
	expect(sendsOf(service)).toEqual([]);
	expect(tab.seen.gone).toBe(0);
	await tab.until(["pending"]);
});

test("C8 the access is checked first: nothing is sent to a review that was lost", async () => {
	const { service, tab } = await heldBack();
	service.revoke("user_1");
	tab.queue.wake();
	await vi.waitFor(() => expect(tab.seen.gone).toBe(1));
	expect(sendsOf(service)).toEqual([]);
});

test("C8 the revision is checked first: nothing is sent on a newer report", async () => {
	const { service, tab } = await heldBack();
	const { manifest } = await madeUpReview();
	service.host.move("rev_1", { ...manifest, snapshotId: "snap_2" });
	tab.queue.wake();
	await tab.until(["newer-report"]);
	expect(sendsOf(service)).toEqual([]);
	await tab.queue.retry("op_1");
	await tab.until([]);
	expect(await operationsOf(service)).toEqual(["op_1"]);
	expect(sendsOf(service)[0]?.body).toMatchObject({ snapshotId: "snap_2" });
});

test.each(["metadata-only", "selective-source", "a-policy-of-tomorrow", ""])(
	"C8 the policy is checked first: nothing is sent once it's “%s”",
	async (policy) => {
		const { service, tab } = await heldBack();
		service.binding.policy = policy;
		tab.queue.wake();
		await tab.until(["stricter-policy"]);
		expect(sendsOf(service)).toEqual([]);
		await tab.queue.retry("op_1");
		await tab.until([]);
	},
);

test("C8 all four checks are one read of the review, and one is enough for all that waits", async () => {
	const { service, tab } = await heldBack();
	service.failing(onSends("down"));
	await tab.queue.add(at, "op_2", { ...approve, body: "Again." });
	service.failing(undefined);
	service.received.length = 0;
	tab.queue.wake();
	await tab.until([]);
	expect(service.received.filter(isRead)).toHaveLength(1);
	expect(await operationsOf(service)).toEqual(["op_1", "op_2"]);
});

test("C8 the read that opens a review is the check before what waited is sent", async () => {
	const { service, factory, tab } = await heldBack();
	tab.queue.stop();
	const next = await tabOn(service, factory);
	next.queue.start();
	await next.until([]);
	await next.queue.add(at, "op_2", { ...approve, body: "Again." });
	await next.until([]);
	expect(service.received.filter(isRead)).toHaveLength(1);
	expect(await operationsOf(service)).toEqual(["op_1", "op_2"]);
});

test("C8 with no answer the queue tries again on its own, each time later", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(() => "down");
	await tab.queue.add(at, "op_1", approve);
	await tab.until(["pending"]);
	service.received.length = 0;
	for (const [seconds, count] of [
		[4, 0],
		[2, 1],
		[8, 1],
		[4, 2],
		[600, 13],
	] as const) {
		await vi.advanceTimersByTimeAsync(seconds * 1000);
		await vi.waitFor(() => expect(service.received.length).toBeGreaterThanOrEqual(count));
		expect(service.received.length).toBeLessThanOrEqual(count + 1);
	}
	service.failing(undefined);
	await vi.advanceTimersByTimeAsync(61_000);
	await tab.until([]);
	expect(await operationsOf(service)).toEqual(["op_1"]);
});

test("C12 after a 429 no request leaves until the time that the service asked for", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(onSends(faults.tooMany));
	await tab.queue.add(at, "op_1", approve);
	await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
	await tab.until(["pending"]);
	service.failing(undefined);
	service.received.length = 0;
	tab.queue.wake();
	await tab.queue.add(at, "op_2", { ...approve, body: "Again." });
	await vi.advanceTimersByTimeAsync(29_000);
	expect(service.received).toEqual([]);
	await vi.advanceTimersByTimeAsync(2000);
	await tab.until([]);
	expect(await operationsOf(service)).toEqual(["op_1", "op_2"]);
});

test("C9 an action whose answer was lost is on the service once, after a reload too", async () => {
	const service = await madeUpService();
	const factory = new MemoryFactory();
	const first = await tabOn(service, factory);
	service.failing(onSends("lost"));
	await first.queue.add(at, "c_1", commentOf("c_1"));
	await vi.waitFor(async () => expect(await service.events()).toHaveLength(1));
	await first.until(["pending"]);
	first.queue.stop();
	service.failing(undefined);
	const next = await tabOn(service, factory);
	next.queue.wake();
	await next.until([]);
	expect(sendsOf(service)).toHaveLength(2);
	expect(await operationsOf(service)).toEqual(["c_1"]);
});

test("C9 two tabs send five actions as five events, in order", async () => {
	const service = await madeUpService();
	const factory = new MemoryFactory();
	// Tabs share the browser's locks. Here both share one.
	const lock = browserLock(undefined);
	const tabs = [await tabOn(service, factory, lock), await tabOn(service, factory, lock)];
	service.signIn(undefined);
	const operations = ["op_1", "op_2", "op_3", "op_4", "op_5"];
	for (const operationId of operations) {
		await tabs[0]?.queue.add(at, operationId, { ...approve, body: operationId });
	}
	await vi.waitFor(() => expect(tabs[0]?.seen.signIn.at(-1)).toBe(true));
	service.signIn("user_1");
	service.received.length = 0;
	for (const { queue } of tabs) {
		queue.wake();
	}
	await tabs[1]?.until([]);
	expect(await operationsOf(service)).toEqual(operations);
	expect(sendsOf(service)).toHaveLength(5);
	expect(tabs.flatMap(({ seen }) => seen.settled).toSorted()).toEqual(operations);
});

test("C10 an action on the old revision isn't sent to the new one, and stays with its text", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(onSends("down"));
	await tab.queue.add(at, "c_1", commentOf("c_1", "On the old code."));
	await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
	await tab.until(["pending"]);
	service.host.move("rev_1", movedOn(await madeUpReview()));
	service.failing(undefined);
	service.received.length = 0;
	tab.queue.wake();
	await tab.until(["other-revision"]);
	expect((await tab.rows())[0]?.action).toMatchObject({ body: "On the old code." });
	await tab.queue.retry("c_1");
	await tab.until(["other-revision"]);
	expect(sendsOf(service)).toEqual([]);
	expect(await service.events()).toEqual([]);
});

test("C10 a move that only the send meets is found out by reading the review again", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.host.move("rev_1", movedOn(await madeUpReview()));
	await tab.queue.add(at, "op_1", approve);
	await tab.until(["other-revision"]);
	expect(sendsOf(service)).toHaveLength(1);
	expect(await service.events()).toEqual([]);
});

test("C10 an action whose answer was lost before the move counts as synced", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(onSends("lost"));
	await tab.queue.add(at, "op_1", approve);
	await vi.waitFor(async () => expect(await service.events()).toHaveLength(1));
	await tab.until(["pending"]);
	service.host.move("rev_1", movedOn(await madeUpReview()));
	service.failing(undefined);
	tab.queue.wake();
	await tab.until([]);
	expect(tab.seen.settled).toEqual(["op_1"]);
	expect(await operationsOf(service)).toEqual(["op_1"]);
});

test("C8 what the reviewer does while it's down makes no try later", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(() => "down");
	const operations = ["op_1", "op_2", "op_3", "op_4", "op_5"];
	for (const [index, operationId] of operations.entries()) {
		service.received.length = 0;
		await tab.queue.add(at, operationId, commentOf(operationId));
		await vi.waitFor(() => expect(service.received).toHaveLength(1));
		await tab.until(operations.slice(0, index + 1).map(() => "pending"));
	}
	service.failing(undefined);
	await vi.advanceTimersByTimeAsync(5000);
	await tab.until([]);
	expect(await operationsOf(service)).toEqual(operations);
});

test("C3 a decision made over again takes the place of the one that failed", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(onSends(faults.refused));
	await tab.queue.add(at, "op_1", approve);
	await tab.queue.add(at, "op_2", { kind: "unmark-file", fileId: files.changed });
	await tab.queue.add(at, "op_3", { kind: "unmark-file", fileId: files.binary });
	await tab.until(["refused", "refused", "refused"]);
	service.failing(undefined);
	await tab.queue.add(at, "op_4", { ...approve, body: "Again." });
	await tab.queue.add(at, "op_5", {
		kind: "mark-file",
		fileId: files.changed,
		contextDigest: `sha256:${"5".repeat(64)}`,
	});
	await tab.until(["refused"]);
	expect((await tab.rows()).map(({ operationId }) => operationId)).toEqual(["op_3"]);
	expect(await operationsOf(service)).toEqual(["op_4", "op_5"]);
});

test("C10 another reviewer's operation of the same ID doesn't count as one's own", async () => {
	const { service, tab } = await heldBack();
	service.signIn("user_2");
	await reviewClient(service.fetch).send("rev_1", {
		operationId: "op_1",
		snapshotId: "snap_1",
		action: approve,
	});
	service.signIn("user_1");
	service.host.move("rev_1", movedOn(await madeUpReview()));
	tab.queue.wake();
	await tab.until(["other-revision"]);
	expect(tab.seen.settled).toEqual([]);
});

test("C10 a decision made over again leaves the one that failed on another revision", async () => {
	const { service, tab } = await heldBack();
	service.host.move("rev_1", movedOn(await madeUpReview()));
	service.failing(undefined);
	tab.queue.wake();
	await tab.until(["other-revision"]);
	const now = { snapshotId: "snap_2", comparisonId: "cmp_2" };
	await tab.queue.add(now, "op_new", { ...approve, body: "Again." });
	await vi.waitFor(async () => expect(await operationsOf(service)).toEqual(["op_new"]));
	await tab.until(["other-revision"]);
	expect((await tab.rows()).map(({ operationId }) => operationId)).toEqual(["op_1"]);
});

test.each(["internal_error", "invalid_request", "conflict"] as const)(
	"C12 a 429 with the code %s waits, and never fails the action",
	async (code) => {
		const service = await madeUpService();
		const tab = await tabOn(service, new MemoryFactory());
		service.failing(onSends({ ...faults.tooMany, error: { code, message: "Too many." } }));
		await tab.queue.add(at, "op_1", approve);
		await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
		await new Promise((resolve) => {
			setTimeout(resolve, 50);
		});
		await tab.until(["pending"]);
		expect(sendsOf(service)).toHaveLength(1);
	},
);

test("C3 an action that was recorded as another account's isn't settled", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.signIn("user_2");
	await tab.queue.add(at, "op_1", approve);
	await vi.waitFor(() => expect(tab.seen.signIn.at(-1)).toBe(true));
	expect(tab.seen.settled).toEqual([]);
	await tab.until(["pending"]);
	// Once the first account is back, it's sent as theirs too.
	service.signIn("user_1");
	tab.queue.wake();
	await tab.until([]);
	expect(tab.seen.settled).toEqual(["op_1"]);
});

const act = (kind: "resolve-finding" | "reopen-finding", evidenceId = "ev_1") => ({
	kind,
	evidenceId,
});
test("what was done last to a finding replaces what wasn't sent, and nothing that may have arrived", async () => {
	const service = await madeUpService();
	const tab = await tabOn(service, new MemoryFactory());
	service.failing(onSends("lost"));
	await tab.queue.add(at, "op_1", act("resolve-finding"));
	await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
	service.failing(onSends("down"));
	await tab.queue.add(at, "op_2", act("reopen-finding"));
	await tab.queue.add(at, "op_other", act("resolve-finding", "ev_2"));
	await tab.queue.add(at, "op_3", act("resolve-finding"));
	await tab.queue.add(at, "op_4", act("reopen-finding"));
	expect((await tab.rows()).map(({ operationId }) => operationId)).toEqual([
		"op_1",
		"op_other",
		"op_4",
	]);
	service.failing(undefined);
	tab.queue.wake();
	await tab.until(["refused"]);
	expect(await operationsOf(service)).toEqual(["op_1", "op_4"]);
});

const undoOf = (batchId: string): ReviewAction => ({ kind: "undo-group", batchId });
/** A service whose review has a group of two files, and a tab on it. */
async function onGroup() {
	const patterns = [madeUpGroup()];
	const service = await madeUpService(withGroups(await madeUpReview(), patterns));
	const tab = await tabOn(service, new MemoryFactory());
	const kindsSent = () =>
		sendsOf(service).map(({ body }) => (body as { action: ReviewAction }).action.kind);
	return { patterns, service, tab, kindsSent };
}

test("group: C7 a group that is refused takes its waiting undo along, and no undo is sent", async () => {
	const { patterns, service, tab, kindsSent } = await onGroup();
	service.failing(onSends("down"));
	await tab.queue.add(at, "op_1", markOf(madeUpGroup()));
	await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
	expect(await tab.queue.undoGroup(at, "op_2", "op_1")).toBe(true);
	await tab.until(["pending", "pending"]);

	patterns.splice(0, 1, madeUpGroup("cmp_1", "7"));
	service.failing(undefined);
	tab.queue.wake();
	await tab.until([]);
	expect(new Set(kindsSent())).toEqual(new Set(["mark-group"]));
	expect(await service.events()).toEqual([]);
});

test("group: C7 a refusal for any other reason takes the undo along too", async () => {
	const { service, tab, kindsSent } = await onGroup();
	service.failing(onSends("down"));
	await tab.queue.add(at, "op_1", markOf(madeUpGroup()));
	await vi.waitFor(() => expect(sendsOf(service)).toHaveLength(1));
	await tab.queue.undoGroup(at, "op_2", "op_1");
	service.failing(onSends(faults.refused));
	tab.queue.wake();
	await tab.until([]);
	expect(kindsSent()).not.toContain("undo-group");
});

test("group: C7 a group that changed on the same snapshot fails so, after one more try", async () => {
	const { patterns, service, tab } = await onGroup();
	patterns.splice(0, 1, madeUpGroup("cmp_1", "7"));
	await tab.queue.add(at, "op_1", markOf(madeUpGroup()));
	await tab.until(["group-changed"]);
	expect(sendsOf(service)).toHaveLength(2);

	// Confirmed again as it is now, it takes the place of the one that failed.
	await tab.queue.add(at, "op_2", markOf(madeUpGroup("cmp_1", "7")));
	await tab.until([]);
	expect(await operationsOf(service)).toEqual(["op_2"]);
});

test("group: C7 a second conflict on anything else keeps the service's words", async () => {
	const { service, tab } = await onGroup();
	const error = { code: "conflict", message: "Try later." } as const;
	service.failing(onSends({ status: 409, error }));
	await tab.queue.add(at, "op_1", { kind: "decide", decision: "comment", body: "Good." });
	await tab.until(["refused"]);
	expect((await tab.rows())[0]?.failure?.message).toBe("Try later.");
});

test("group: C7 a group on a review that moved on fails as anything else does", async () => {
	const { service, tab } = await onGroup();
	service.host.move("rev_1", movedOn(await madeUpReview()));
	await tab.queue.add(at, "op_1", markOf(madeUpGroup()));
	await tab.until(["other-revision"]);
	expect(await service.events()).toEqual([]);
});

test("group: C13 an undo of a group that was never sent removes its row and sends nothing", async () => {
	const { service, tab } = await onGroup();
	service.signIn(undefined);
	tab.queue.wake();
	await tab.queue.add(at, "op_1", markOf(madeUpGroup()));
	await vi.waitFor(() => expect(tab.seen.signIn).toContain(true));
	expect(await tab.queue.undoGroup(at, "op_2", "op_1")).toBe(false);
	await tab.until([]);
	service.signIn("user_1");
	tab.queue.wake();
	expect(sendsOf(service)).toEqual([]);
});

test("group: C13 an undo of a group that may have arrived goes after it", async () => {
	const { service, tab } = await onGroup();
	service.failing(onSends("lost"));
	await tab.queue.add(at, "op_1", markOf(madeUpGroup()));
	await vi.waitFor(async () => expect(await service.events()).toHaveLength(1));
	await tab.queue.undoGroup(at, "op_2", "op_1");
	service.failing(undefined);
	tab.queue.wake();
	await tab.until([]);
	expect(await operationsOf(service)).toEqual(["op_1", "op_2"]);
});

test("group: C13 an undo that fails by itself stays, and a later one takes its place", async () => {
	const { service, tab } = await onGroup();
	await tab.queue.add(at, "op_1", markOf(madeUpGroup()));
	await tab.until([]);
	service.failing(onSends(faults.refused));
	await tab.queue.undoGroup(at, "op_2", "op_1");
	await tab.until(["refused"]);
	await tab.queue.undoGroup(at, "op_3", "op_1");
	await vi.waitFor(async () => {
		const rows = await tab.rows();
		expect(rows.map(({ operationId, failure }) => [operationId, failure?.kind])).toEqual([
			["op_3", "refused"],
		]);
	});
	service.failing(undefined);
	await tab.queue.retry("op_3");
	await tab.until([]);
	expect(await operationsOf(service)).toEqual(["op_1", "op_3"]);
	expect(undoOf("op_1")).toEqual((await service.events()).at(-1)?.action);
});
