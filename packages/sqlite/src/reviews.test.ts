import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Anchor, ReviewAction, ReviewEvent } from "@mergemap/contracts";
import { afterEach, beforeEach, expect, test } from "vitest";

import { openStore } from "./store";
import type { LocalStore } from "./store";
import {
	addMark,
	filesIn,
	locationIn,
	manifestOf,
	marksIn,
	scope,
	temporaryFolder,
	workspaceFolder,
} from "./test-support";

const SECRET = "what the reviewer thinks of it";
const { reviewId, reviewerId: actorId, comparisonId } = scope;

let directory: string;
let remove: () => void;
let store: LocalStore;

const open = () => openStore(locationIn(directory));

beforeEach(async () => {
	({ directory, remove } = temporaryFolder());
	store = await open();
});
afterEach(async () => {
	await store.close();
	remove();
});

const pathOf = (name: string): string => join(workspaceFolder(directory), name);

const eventOf = (operationId: string, action: ReviewAction): Omit<ReviewEvent, "sequence"> => ({
	operationId,
	snapshotId: "snap_1",
	action,
	actorId,
	reviewId,
	comparisonId,
	at: "2026-01-05T10:00:00Z",
});
const decide = (operationId: string, body = "") =>
	eventOf(operationId, { kind: "decide", decision: "comment", body });
const markIt = (operationId: string) =>
	eventOf(operationId, {
		kind: "mark-file",
		fileId: `file_${operationId}`,
		contextDigest: `sha256:${"5".repeat(64)}`,
	});

/** A comparison whose commits are told by one digit. */
const comparisonOf = (digit: string, base = "b") => ({
	id: `cmp_${digit}`,
	base: base.repeat(40),
	head: digit.repeat(40),
});
const append = (event: Omit<ReviewEvent, "sequence">) =>
	store.reviews.transaction(event.reviewId, (held) => held.append(event));
const eventsOf = (id = reviewId) => store.reviews.transaction(id, async ({ events }) => events);

const lines = (startLine: number, endLine = startLine, side: "old" | "new" = "new"): Anchor => ({
	comparisonId,
	fileId: "file_scheduler",
	blob: "2".repeat(40),
	state: "current",
	target: { kind: "lines", side, startLine, endLine, contextDigest: `sha256:${"5".repeat(64)}` },
});
const wholeFile: Anchor = { ...lines(1), target: { kind: "file" } };

test("C14: events, drafts and the current snapshot are there after the store opens again", async () => {
	const first = await append(decide("op_1"));
	const second = await append(decide("op_2"));
	await append({ ...decide("op_3"), reviewId: "rev_2" });
	await store.drafts.keep(scope, { anchor: wholeFile, body: "Why?" });
	await store.reviews.setSnapshotId(reviewId, "snap_1", comparisonOf("1"));
	await store.reviews.setSnapshotId(reviewId, "snap_2", comparisonOf("2"));
	await store.close();
	store = await open();

	expect([first.sequence, second.sequence]).toEqual([1, 2]);
	expect(await eventsOf()).toEqual([first, second]);
	expect((await eventsOf("rev_2")).map(({ sequence }) => sequence)).toEqual([1]);
	expect(await store.drafts.list(scope)).toEqual([{ anchor: wholeFile, body: "Why?" }]);
	expect(await store.reviews.snapshotId(reviewId)).toBe("snap_2");
	expect(await store.reviews.snapshotId("rev_2")).toBeUndefined();
	const seen = await store.reviews.transaction(reviewId, async ({ snapshotId }) => snapshotId);
	expect(seen).toBe("snap_2");
});

test("C14: opens a store of the version before, and keeps its marks and unsent actions", async () => {
	await addMark(store.marks, "op_1");
	const [marks, pending] = [await marksIn(store.marks), await store.pending.list()];
	await store.close();
	const old = new DatabaseSync(pathOf("log.sqlite"));
	old.exec(
		"DROP TABLE events; DROP TABLE drafts; DROP TABLE reviews; DROP TABLE comparisons; PRAGMA user_version = 1",
	);
	old.close();

	store = await open();

	expect(await marksIn(store.marks)).toEqual(marks);
	expect(await store.pending.list()).toEqual(pending);
	const event = await append(decide("op_2"));
	expect(await eventsOf()).toEqual([event]);
});

test("C12: an event counts as one unsent action, whether it wrote marks or not", async () => {
	const marked = await store.reviews.transaction(reviewId, async (held) => {
		await addMark(held.marks, "op_1");
		return held.append(markIt("op_1"));
	});
	const decided = await append(decide("op_2"));
	await addMark(store.marks, "op_3");

	const { actions, unreadable } = await store.pending.list();

	expect(unreadable).toEqual([]);
	expect(actions).toEqual([
		{ kind: "event", actorId, operationId: "op_1", event: marked },
		{ kind: "event", actorId, operationId: "op_2", event: decided },
		expect.objectContaining({ kind: "marks", operationId: "op_3" }),
	]);
});

test("C12: two events of one transaction follow each other", async () => {
	const made = await store.reviews.transaction(reviewId, async (held) => [
		await held.append(decide("op_1")),
		await held.append(decide("op_2")),
	]);

	expect(made.map(({ sequence }) => sequence)).toEqual([1, 2]);
	expect(await eventsOf()).toEqual(made);
});

test("C12: an acknowledged event is still found, and its operation makes no other one", async () => {
	const event = await append(decide("op_1"));
	await store.pending.acknowledge({ actorId, operationId: "op_1" });
	const find = (id: string, operationId: string, actor = actorId) =>
		store.reviews.transaction(id, (held) => held.eventOf({ actorId: actor, operationId }));

	expect((await store.pending.list()).actions).toEqual([]);
	expect(await find(reviewId, "op_1")).toEqual(event);
	expect(await find("rev_2", "op_1")).toEqual(event);
	expect(await find(reviewId, "op_1", "user_2")).toBeUndefined();
	expect(await find(reviewId, "op_2")).toBeUndefined();
	await expect(append(decide("op_1"))).rejects.toThrow("UNIQUE");
	expect((await store.pending.list()).actions).toEqual([]);
	// Another actor's operation may have the same ID.
	expect((await append({ ...decide("op_1"), actorId: "user_2" })).sequence).toBe(2);
});

test("C12: nothing of a transaction that throws stays, its marks and its event included", async () => {
	const failure = new Error("The disk is full.");

	await expect(
		store.reviews.transaction(reviewId, async (held) => {
			await addMark(held.marks, "op_1");
			await held.append(markIt("op_1"));
			throw failure;
		}),
	).rejects.toBe(failure);

	expect(await marksIn(store.marks)).toEqual([]);
	expect(await eventsOf()).toEqual([]);
	expect(await store.pending.list()).toEqual({ actions: [], unreadable: [] });
});

test("C12: refuses an event that isn't one or is another review's, and a transaction that ended", async () => {
	const invalid = { code: "invalid-record" };
	await expect(append({ ...decide("op_1"), at: "today" })).rejects.toMatchObject(invalid);
	const elsewhere = store.reviews.transaction("rev_2", (held) => held.append(decide("op_1")));
	await expect(elsewhere).rejects.toMatchObject(invalid);

	const ended = await store.reviews.transaction(reviewId, async (held) => held);
	await expect(ended.append(decide("op_1"))).rejects.toThrow("has ended");
	await expect(ended.eventOf({ actorId, operationId: "op_1" })).rejects.toThrow("has ended");
	await expect(addMark(ended.marks, "op_1")).rejects.toThrow("has ended");
	expect(await eventsOf()).toEqual([]);
});

test("C14: reports an event or a draft on disk that isn't valid, by its name", async () => {
	await append(decide("op_1"));
	await store.drafts.keep(scope, { anchor: wholeFile, body: "Why?" });
	const other = new DatabaseSync(pathOf("log.sqlite"));
	other.exec("UPDATE events SET record = '{}'; UPDATE drafts SET record = '{'");
	other.close();

	await expect(eventsOf()).rejects.toMatchObject({
		code: "invalid-record",
		message: expect.stringContaining("The event 1 of rev_1"),
	});
	const { actions, unreadable } = await store.pending.list();
	expect(actions).toEqual([]);
	expect(unreadable).toMatchObject([{ message: expect.stringContaining("op_1") }]);
	const invalid = { code: "invalid-record" };
	await expect(store.drafts.list(scope)).rejects.toMatchObject(invalid);
	const again = new DatabaseSync(pathOf("log.sqlite"));
	again.exec(`UPDATE drafts SET record = '{"anchor":{},"body":"a"}'`);
	again.close();
	await expect(store.drafts.list(scope)).rejects.toMatchObject(invalid);
	const wrong = { ...wholeFile, blob: "none" };
	await expect(store.drafts.keep(scope, { anchor: wrong, body: "a" })).rejects.toMatchObject(
		invalid,
	);
});

test("C14: a place has one draft, which a blank body removes", async () => {
	const keep = (anchor: Anchor, body: string) => store.drafts.keep(scope, { anchor, body });
	const list = async () => (await store.drafts.list(scope)).map(({ body }) => body);
	await keep(wholeFile, "file");
	await keep(lines(2), "line 2");
	await keep(lines(2, 3), "lines 2 and 3");
	await keep(lines(2, 2, "old"), "the old line 2");
	expect(await list()).toEqual(["file", "lines 2 and 3", "the old line 2"]);

	await keep(wholeFile, "file again");
	await keep(lines(2), " \n");
	await keep(lines(9), "");
	expect(await list()).toEqual(["file again", "the old line 2"]);
	expect(await store.drafts.list({ ...scope, comparisonId: "cmp_2" })).toEqual([]);
	expect(await store.drafts.list({ ...scope, reviewerId: "user_2" })).toEqual([]);
	expect(await store.drafts.list({ ...scope, reviewId: "rev_2" })).toEqual([]);
	expect(await store.pending.list()).toEqual({ actions: [], unreadable: [] });
});

test("C14: clearing the snapshots leaves the reviews, and erase removes them and their text", async () => {
	await store.snapshots.save(manifestOf("snap_1"), []);
	await store.reviews.setSnapshotId(reviewId, "snap_1", comparisonOf("1"));
	const event = await append(decide("op_1", SECRET));
	await store.drafts.keep(scope, { anchor: wholeFile, body: SECRET });

	await store.snapshots.clear();
	expect(await store.reviews.snapshotId(reviewId)).toBe("snap_1");
	expect(await eventsOf()).toEqual([event]);
	expect(await store.drafts.list(scope)).toHaveLength(1);

	await expect(store.erase()).rejects.toMatchObject({ code: "unsent-actions" });
	await store.erase({ discardUnsent: true });
	expect(await store.reviews.snapshotId(reviewId)).toBeUndefined();
	expect(await store.reviews.comparisons(reviewId)).toEqual([]);
	expect(await eventsOf()).toEqual([]);
	expect(await store.drafts.list(scope)).toEqual([]);
	const bytes = Object.values(filesIn(workspaceFolder(directory)));
	expect(bytes.some((content) => content.includes(SECRET))).toBe(false);
});

test("C14: counts the drafts of every review", async () => {
	const { drafts } = await open();
	expect(await drafts.count()).toBe(0);
	await drafts.keep(scope, { anchor: wholeFile, body: "Why?" });
	await drafts.keep({ ...scope, reviewId: "rev_2" }, { anchor: wholeFile, body: "How?" });
	expect(await drafts.count()).toBe(2);
});

test("comparisons: C1 each one a review had is there once, in the order it became the latest", async () => {
	const set = (snapshotId: string, comparison: ReturnType<typeof comparisonOf>, id = reviewId) =>
		store.reviews.setSnapshotId(id, snapshotId, comparison);
	const [one, two] = [comparisonOf("1"), comparisonOf("2")];
	expect(await store.reviews.comparisons(reviewId)).toEqual([]);
	await set("snap_1", one);
	await set("snap_2", two);
	await set("snap_other", one, "rev_2");
	expect(await store.reviews.comparisons(reviewId)).toEqual([
		{ snapshotId: "snap_1", comparison: one },
		{ snapshotId: "snap_2", comparison: two },
	]);

	// Another analysis of the same comparison, which has another snapshot.
	await set("snap_2b", two);
	expect((await store.reviews.comparisons(reviewId)).map(({ snapshotId }) => snapshotId)).toEqual([
		"snap_1",
		"snap_2b",
	]);

	// The head goes back to where it was.
	await set("snap_1", one);
	await store.close();
	store = await open();
	expect(await store.reviews.comparisons(reviewId)).toEqual([
		{ snapshotId: "snap_2b", comparison: two },
		{ snapshotId: "snap_1", comparison: one },
	]);
	expect(await store.reviews.snapshotId(reviewId)).toBe("snap_1");
	expect(await store.reviews.comparisons("rev_2")).toEqual([
		{ snapshotId: "snap_other", comparison: one },
	]);
});

test("comparisons: C1 two runs at once save both, and lose none", async () => {
	const other = await open();
	await Promise.all(
		["1", "2", "3", "4", "5", "6"].map((digit, index) =>
			(index % 2 === 0 ? store : other).reviews.setSnapshotId(
				reviewId,
				`snap_${digit}`,
				comparisonOf(digit),
			),
		),
	);
	await other.close();
	const had = await store.reviews.comparisons(reviewId);
	expect(had).toHaveLength(6);
	expect(had.at(-1)?.snapshotId).toBe(await store.reviews.snapshotId(reviewId));
});

/** A decision on a comparison that goes by a digit. */
const decideOn = (operationId: string, digit: string, snapshotId = `snap_${digit}`) => ({
	...decide(operationId),
	snapshotId,
	comparisonId: `cmp_${digit}`,
});

test("comparisons: C1 a log of the version before gets them from its events and its reviews", async () => {
	await append(decideOn("op_1", "1"));
	await append(decideOn("op_2", "2"));
	await append(decideOn("op_3", "2", "snap_2b"));
	await append(decideOn("op_4", "3"));
	await append({ ...decideOn("op_5", "1"), reviewId: "rev_2" });
	await append({ ...decideOn("op_6", "9"), reviewId: "rev_broken" });
	await store.close();
	const old = new DatabaseSync(pathOf("log.sqlite"));
	old.exec(`DROP TABLE comparisons; PRAGMA user_version = 2;
		INSERT INTO reviews VALUES ('${reviewId}', 'snap_1'), ('rev_2', 'snap_7'), ('rev_3', 'snap_8');
		UPDATE events SET record = '{' WHERE review_id = 'rev_broken'`);
	old.close();

	store = await open();

	const had = await store.reviews.comparisons(reviewId);
	expect(had).toEqual([
		{ snapshotId: "snap_2b", comparison: { id: "cmp_2" } },
		{ snapshotId: "snap_3", comparison: { id: "cmp_3" } },
		// The current one is the latest, though others were worked on since.
		{ snapshotId: "snap_1", comparison: { id: "cmp_1" } },
	]);
	// Nobody worked on the current snapshot, so the log doesn't say which comparison it's of.
	expect(await store.reviews.comparisons("rev_2")).toEqual([
		{ snapshotId: "snap_1", comparison: { id: "cmp_1" } },
		{ snapshotId: "snap_7" },
	]);
	expect(await store.reviews.comparisons("rev_3")).toEqual([{ snapshotId: "snap_8" }]);
	expect(await store.reviews.comparisons("rev_broken")).toEqual([]);

	await store.reviews.setSnapshotId("rev_3", "snap_8", comparisonOf("8"));
	expect(await store.reviews.comparisons("rev_3")).toEqual([
		{ snapshotId: "snap_8", comparison: comparisonOf("8") },
	]);
});
