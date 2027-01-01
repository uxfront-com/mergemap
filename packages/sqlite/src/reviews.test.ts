import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import type { Anchor, ReviewAction, ReviewEvent } from "@mergemap/contracts";
import { isActive } from "@mergemap/review";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { MarkCarrier, ReadEvents, TakeOff } from "./reviews";
import { openStore } from "./store";
import type { LocalStore } from "./store";
import {
	addMark,
	fileChange,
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
		"DROP TABLE events; DROP TABLE drafts; DROP TABLE reviews; DROP TABLE comparisons; DROP TABLE cursors; PRAGMA user_version = 1",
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
	old.exec(`DROP TABLE comparisons; DROP TABLE cursors; PRAGMA user_version = 2;
		ALTER TABLE events DROP COLUMN service_sequence;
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

const SERVICE = "hosted_1";
const content = { files: [fileChange("file_1"), fileChange("file_2")], patterns: [] };
const digestOf = (digit: string): string => `sha256:${digit.repeat(64)}`;
const markOf = (operationId: string, fileId = "file_1", digit = "5") =>
	eventOf(operationId, { kind: "mark-file", fileId, contextDigest: digestOf(digit) });
const unmarkOf = (operationId: string, fileId = "file_1") =>
	eventOf(operationId, { kind: "unmark-file", fileId });

/** The same event with the service's sequence, as it's read. */
const at = (sequence: number, event: Omit<ReviewEvent, "sequence">): ReviewEvent => ({
	...event,
	sequence,
});
const takeIn = (events: Array<ReviewEvent>, fields: Partial<ReadEvents> = {}) =>
	store.reviews.takeIn(
		scope,
		{
			serviceReviewId: SERVICE,
			after: 0,
			events,
			cursor: events.at(-1)?.sequence ?? 0,
			...fields,
		},
		content,
	);
const idsOf = async () => (await eventsOf()).map(({ operationId }) => operationId);
const markedIn = async () =>
	(await marksIn(store.marks)).filter(isActive).map(({ fileId }) => fileId);
/** Marks a file and saves the event of it, as the local page does. */
const markHere = (operationId: string) =>
	store.reviews.transaction(reviewId, async (held) => {
		await addMark(held.marks, operationId, { file: "1" });
		return held.append(markOf(operationId));
	});

test("back: C22 events that are read twice are saved once, and none of them waits to be sent", async () => {
	const waiting = await markHere("op_here");
	const before = await store.pending.list();
	const read = [
		at(1, markOf("op_1", "file_2")),
		at(2, decide("op_2")),
		at(4, unmarkOf("op_4", "file_2")),
	];

	expect(await takeIn(read)).toBe(4);
	const events = await eventsOf();
	expect(events.map(({ sequence }) => sequence)).toEqual([1, 2, 3, 4]);
	expect(events[0]).toEqual(waiting);
	expect(await markedIn()).toEqual(["file_1"]);

	const after = { after: 4, cursor: 4 };
	expect(await takeIn(read, after)).toBeUndefined();
	expect(await takeIn(read)).toBeUndefined();
	expect(await eventsOf()).toEqual(events);
	expect(await store.pending.list()).toEqual(before);
	expect(before.actions).toHaveLength(1);
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(4);
});

test("back: C22 an event that's here only gets its place, which can change what counts", async () => {
	await markHere("op_here");
	expect(await takeIn([at(1, unmarkOf("op_1"))])).toBe(2);
	// Made before the unmark came back, and not on the service yet.
	expect(await idsOf()).toEqual(["op_here", "op_1"]);
	expect(await markedIn()).toEqual([]);

	await store.pending.acknowledge({ actorId, operationId: "op_here" });
	expect(await takeIn([at(2, markOf("op_here"))], { after: 1 })).toBe(1);
	expect(await idsOf()).toEqual(["op_1", "op_here"]);
	expect(await markedIn()).toEqual(["file_1"]);
	// The next one made here goes after every other one.
	expect((await append(decide("op_next"))).sequence).toBe(3);
});

test("back: C22 a write that fails halfway changes nothing", async () => {
	await markHere("op_here");
	const before = [await eventsOf(), await marksIn(store.marks), await store.pending.list()];
	const invalid = { ...at(3, decide("op_3")), at: "today" };

	const read = [at(1, markOf("op_1", "file_2")), at(2, markOf("op_here")), invalid];
	await expect(takeIn(read)).rejects.toMatchObject({ code: "invalid-record" });

	expect([await eventsOf(), await marksIn(store.marks), await store.pending.list()]).toEqual(
		before,
	);
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(0);
	// The place of the one that was here went back too, or this would come after it.
	expect(await takeIn([at(1, unmarkOf("op_1"))])).toBe(2);
	expect(await idsOf()).toEqual(["op_here", "op_1"]);

	// A failure at the last write, that of the marks.
	const other = new DatabaseSync(pathOf("log.sqlite"));
	other.exec(
		"CREATE TRIGGER no_marks BEFORE INSERT ON marks BEGIN SELECT RAISE(ABORT, 'The disk is full.'); END",
	);
	other.close();
	const events = await eventsOf();
	await expect(
		takeIn([at(2, markOf("op_2", "file_2"))], { after: 1, cursor: 2 }),
	).rejects.toThrow();
	expect(await eventsOf()).toEqual(events);
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(1);
});

test("back: C22 each comparison has its own cursor, and so does each review of the service", async () => {
	await takeIn([at(3, markOf("op_1"))], { cursor: 5 });
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(5);
	expect(await store.reviews.cursor({ ...scope, comparisonId: "cmp_2" }, SERVICE)).toBe(0);
	expect(await store.reviews.cursor({ ...scope, reviewId: "rev_2" }, SERVICE)).toBe(0);
	expect(await store.reviews.cursor(scope, "hosted_2")).toBe(0);

	// The same review on another pull request starts over, and its order is the one that counts.
	await takeIn([at(1, unmarkOf("op_2")), at(2, markOf("op_1"))], { serviceReviewId: "hosted_2" });
	expect(await idsOf()).toEqual(["op_2", "op_1"]);
	expect(await store.reviews.cursor(scope, "hosted_2")).toBe(2);

	// The other comparison's events lost the places that they had there, too.
	const elsewhere = { ...scope, reviewId: "rev_3", comparisonId: "cmp_2" };
	const third = { reviewId: "rev_3" };
	const other = { ...at(8, decide("op_8")), ...third, comparisonId: "cmp_2" };
	const first = { serviceReviewId: SERVICE, after: 0, events: [other], cursor: 8 };
	await store.reviews.takeIn(elsewhere, first, content);
	const events = [{ ...at(1, decide("op_9")), ...third }];
	const second = { serviceReviewId: "hosted_2", after: 0, events, cursor: 1 };
	await store.reviews.takeIn({ ...scope, reviewId: "rev_3" }, second, content);
	const ids = (await eventsOf("rev_3")).map(({ operationId }) => operationId);
	expect(ids).toEqual(["op_8", "op_9"]);
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(0);
});

test("back: C22 a read from the start gives every place again", async () => {
	await takeIn([at(7, markOf("op_1")), at(9, unmarkOf("op_2"))]);
	expect(await markedIn()).toEqual([]);

	await takeIn([at(1, unmarkOf("op_2")), at(2, markOf("op_1"))]);

	expect(await store.reviews.cursor(scope, SERVICE)).toBe(2);
	expect(await idsOf()).toEqual(["op_2", "op_1"]);
	expect(await markedIn()).toEqual(["file_1"]);
});

test("back: C22 two runs that read at once lose nothing", async () => {
	const other = await open();
	const read = (stores: LocalStore, after: number, ...events: Array<ReviewEvent>) =>
		stores.reviews.takeIn(
			scope,
			{ serviceReviewId: SERVICE, after, events, cursor: events.at(-1)?.sequence ?? after },
			content,
		);
	const [one, two, three] = [
		at(1, markOf("op_1")),
		at(2, unmarkOf("op_2")),
		at(3, markOf("op_3", "file_2")),
	];
	await Promise.all([read(store, 0, one, two), read(other, 0, one, two, three)]);
	expect(await idsOf()).toEqual(["op_1", "op_2", "op_3"]);
	expect(await markedIn()).toEqual(["file_2"]);

	// One that went on from a later cursor than the other run began again at is left for the next time.
	await read(other, 0, one);
	expect(await read(store, 3, at(4, decide("op_4")))).toBeUndefined();
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(1);
	await other.close();
});

test("back: C22 an operation of another local review stays there", async () => {
	await append({ ...markOf("op_1"), reviewId: "rev_2" });
	expect(await takeIn([at(1, markOf("op_1"))])).toBeUndefined();
	expect(await eventsOf()).toEqual([]);

	// Nor does its place go to the event here that has the same sequence.
	await append(decide("op_own"));
	await takeIn([at(2, decide("op_2")), at(3, markOf("op_1"))]);
	expect(await idsOf()).toEqual(["op_own", "op_2"]);
	expect(await eventsOf("rev_2")).toHaveLength(1);
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(3);
});

test("back: C22 erase removes the cursors, so the same events come back after the next sign-in", async () => {
	const read = [at(1, markOf("op_1"))];
	await takeIn(read);
	await store.erase();
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(0);
	expect(await takeIn(read)).toBe(1);
	expect(await markedIn()).toEqual(["file_1"]);
});

test("back: C22 a log of the version before keeps its events, none with a place", async () => {
	const event = await markHere("op_here");
	await store.close();
	const old = new DatabaseSync(pathOf("log.sqlite"));
	old.exec(
		"DROP TABLE cursors; ALTER TABLE events DROP COLUMN service_sequence; PRAGMA user_version = 3",
	);
	old.close();

	store = await open();

	expect(await eventsOf()).toEqual([event]);
	expect(await store.reviews.cursor(scope, SERVICE)).toBe(0);
	await takeIn([at(1, unmarkOf("op_1")), at(2, markOf("op_here"))]);
	expect(await idsOf()).toEqual(["op_1", "op_here"]);
});

const newOperationId = (): string => "op_new";

/** Marks a file on the comparison of `scope`, with its event, and gives the same mark on another. */
async function markedOn(latestId: string) {
	const mark = await store.reviews.transaction(reviewId, async (held) => {
		const made = await addMark(held.marks, "op_1");
		await held.append(markIt("op_1"));
		return made;
	});
	return { mark, carried: { ...mark, comparisonId: latestId } };
}
const marksAt = (id: string) =>
	store.marks.transaction({ ...scope, comparisonId: id }, (marks) => marks.list());

test("carry: the marks land with the move, and nothing of them waits to be sent", async () => {
	const [one, two] = [{ ...comparisonOf("1"), id: comparisonId }, comparisonOf("2")];
	const carry = vi.fn<MarkCarrier["carry"]>(async () => []);
	const carrier = { reviewerId: actorId, carry, newOperationId };
	await store.reviews.setSnapshotId(reviewId, "snap_1", one, carrier);
	expect(carry).not.toHaveBeenCalled();
	const { mark, carried } = await markedOn(two.id);
	await addMark(store.marks, "op_old");
	const other = { ...scope, reviewerId: "user_2" };
	const history = mark.history.map((entry) => ({ ...entry, actorId: "user_2" }));
	const theirs = { ...mark, reviewerId: "user_2", history };
	await store.marks.transaction(other, (marks) => marks.put([theirs]));
	const elsewhere = { ...scope, reviewId: "rev_2" };
	const ofAnother = mark.history.map((entry) => ({ ...entry, operationId: "op_elsewhere" }));
	await store.marks.transaction(elsewhere, (marks) =>
		marks.put([{ ...mark, reviewId: "rev_2", history: ofAnother }]),
	);
	const pending = await store.pending.list();

	carry.mockResolvedValue([carried]);
	await store.reviews.setSnapshotId(reviewId, "snap_2", two, carrier);

	expect(carry).toHaveBeenCalledExactlyOnceWith({
		snapshotId: "snap_1",
		comparisonId,
		marks: await marksAt(comparisonId),
		events: await eventsOf(),
	});
	expect(carry.mock.calls[0]?.[0].marks).toHaveLength(2);
	expect(await marksAt(two.id)).toEqual([carried]);
	expect(await store.pending.list()).toEqual(pending);
});

test("carry: a move whose marks fail doesn't happen", async () => {
	const [one, two] = [{ ...comparisonOf("1"), id: comparisonId }, comparisonOf("2")];
	await store.reviews.setSnapshotId(reviewId, "snap_1", one);
	const { mark, carried } = await markedOn(two.id);
	const failure = new Error("It can't be read.");
	const moveWith = (carry: MarkCarrier["carry"]) =>
		store.reviews.setSnapshotId(reviewId, "snap_2", two, {
			reviewerId: actorId,
			carry,
			newOperationId,
		});

	const fail = async () => {
		throw failure;
	};
	await expect(moveWith(fail)).rejects.toBe(failure);
	// The second one is on another comparison than the one the review moves to.
	await expect(moveWith(async () => [carried, mark])).rejects.toMatchObject({
		code: "invalid-record",
	});

	expect(await store.reviews.snapshotId(reviewId)).toBe("snap_1");
	expect(await store.reviews.comparisons(reviewId)).toHaveLength(1);
	expect(await marksAt(two.id)).toEqual([]);
});

test("carry: a log that doesn't say the comparison of the snapshot leaves it out", async () => {
	await store.reviews.setSnapshotId(reviewId, "snap_1", comparisonOf("1"));
	const database = new DatabaseSync(pathOf("log.sqlite"));
	database.exec("UPDATE comparisons SET comparison_id = NULL, base = NULL, head = NULL");
	database.close();
	const carry = vi.fn<MarkCarrier["carry"]>(async () => []);
	const carrier = { reviewerId: actorId, carry, newOperationId };
	await store.reviews.setSnapshotId(reviewId, "snap_2", comparisonOf("2"), carrier);
	expect(carry).toHaveBeenCalledExactlyOnceWith({ snapshotId: "snap_1", marks: [], events: [] });
});

test("carry: the events come in the service's order, and not in the order they got here", async () => {
	const carry = vi.fn<MarkCarrier["carry"]>(async () => []);
	const carrier = { reviewerId: actorId, carry, newOperationId };
	await store.reviews.setSnapshotId(reviewId, "snap_1", { ...comparisonOf("1"), id: comparisonId });
	await markHere("op_here");
	await takeIn([at(1, unmarkOf("op_1"))]);
	await store.pending.acknowledge({ actorId, operationId: "op_here" });
	await takeIn([at(2, markOf("op_here"))], { after: 1 });

	await store.reviews.setSnapshotId(reviewId, "snap_2", comparisonOf("2"), carrier);
	const given = carry.mock.calls[0]?.[0].events.map(({ operationId }) => operationId);
	expect(given).toEqual(["op_1", "op_here"]);
});

/** Moves to another comparison than the one of `scope`, back to it, and takes `op_1`'s mark off there. */
async function returnWith(sent: Array<string>, unmarkedBy = "op_unmark") {
	const [one, two] = [{ ...comparisonOf("1"), id: comparisonId }, comparisonOf("2")];
	const carry = vi.fn<MarkCarrier["carry"]>(async () => []);
	const carrier = { reviewerId: actorId, carry, newOperationId };
	await store.reviews.setSnapshotId(reviewId, "snap_1", one, carrier);
	const { mark } = await markedOn(two.id);
	await store.reviews.setSnapshotId(reviewId, "snap_2", two, carrier);
	await append({ ...unmarkOf(unmarkedBy), comparisonId: two.id });
	for (const operationId of sent) {
		await store.pending.acknowledge({ actorId, operationId });
	}
	const at = "2026-01-06T10:00:00Z";
	const entry = { kind: "unmarked", operationId: unmarkedBy, actorId, at } as const;
	carry.mockResolvedValue([{ ...mark, history: [...mark.history, entry] }]);
	await store.reviews.setSnapshotId(reviewId, "snap_1", one, carrier);
	return { mark, at };
}
const pendingIds = async () =>
	(await store.pending.list()).actions.map(({ operationId }) => operationId);

test.each([
	{ sent: [], waiting: ["op_1", "op_unmark", "op_new"] },
	{ sent: ["op_unmark"], waiting: ["op_1", "op_new"] },
	{ sent: ["op_1"], waiting: ["op_unmark", "op_new"] },
	{ sent: ["op_1", "op_unmark"], waiting: [] },
])("late: C7 a return that takes a mark off with $sent sent leaves $waiting", async (given) => {
	const { mark, at } = await returnWith(given.sent);
	expect(await pendingIds()).toEqual(given.waiting);
	const event = (await eventsOf()).find(({ operationId }) => operationId === "op_new");
	expect(event).toEqual(
		given.waiting.length === 0
			? undefined
			: {
					...eventOf("op_new", { kind: "unmark-file", fileId: mark.fileId }),
					sequence: 3,
					at,
				},
	);
});

test("late: C7 an unmark that can't be added undoes the move", async () => {
	await append(decide("op_new"));
	await expect(returnWith([])).rejects.toThrow();
	expect(await store.reviews.snapshotId(reviewId)).toBe("snap_2");
	expect((await marksAt(comparisonId)).map(isActive)).toEqual([true]);
});

/** A mark that the service gives on the comparison of `scope`. */
const hostedMark = (operationId: string, file: string) => ({
	...scope,
	fileId: `file_${file}`,
	patchDigest: digestOf("3"),
	contextDigest: digestOf("5"),
	operationId,
	history: [{ kind: "marked" as const, operationId, actorId, at: "2026-01-05T10:00:00Z" }],
});

test("late: C8 a hosted mark lands unless the file is marked, has unsent work or was ruled on", async () => {
	await takeIn([at(1, markOf("op_known", "file_2"))]);
	await takeIn([at(2, unmarkOf("op_known_off", "file_2"))], { after: 1, cursor: 2 });
	await addMark(store.marks, "op_marks", { file: "marked" });
	await store.pending.acknowledge({ actorId, operationId: "op_marks" });
	await append(unmarkOf("op_unsent", "file_waiting"));
	// On another comparison, and marked with others, so only its marks name the file.
	const ofGroup = { ...hostedMark("op_group", "grouped"), comparisonId: "cmp_2" };
	await store.marks.transaction({ ...scope, comparisonId: "cmp_2" }, (marks) =>
		marks.put([ofGroup]),
	);
	const [before, pending] = [await marksAt(comparisonId), await store.pending.list()];
	const left = [
		hostedMark("op_a", "marked"),
		hostedMark("op_b", "waiting"),
		hostedMark("op_c", "grouped"),
	];
	const off = hostedMark("op_d", "off");
	const unmarked = {
		...off,
		history: [
			...off.history,
			{ ...off.history[0], kind: "unmarked" as const },
		] as typeof off.history,
	};
	const known = hostedMark("op_known", "2");

	expect(await store.reviews.takeMarks(scope, [...left, unmarked, known], true)).toBe(false);
	expect(await marksAt(comparisonId)).toEqual(before);

	const fresh = hostedMark("op_there", "fresh");
	expect(await store.reviews.takeMarks(scope, [...left, fresh], true)).toBe(true);
	expect(await store.reviews.takeMarks(scope, [known], false)).toBe(true);
	const marks = await marksAt(comparisonId);
	expect(marks).toContainEqual(fresh);
	expect(marks).toContainEqual(known);
	expect(await store.pending.list()).toEqual(pending);
});

test("late: C8 an entry of the log that can't be read keeps no hosted mark out", async () => {
	await addMark(store.marks, "op_broken");
	const database = new DatabaseSync(pathOf("log.sqlite"));
	database.exec("UPDATE operations SET marks = 'not JSON'");
	database.close();
	expect(await store.reviews.takeMarks(scope, [hostedMark("op_1", "a")], true)).toBe(true);
});

test("late: C8 only an unmark from another comparison that is new here is told of, and writes anywhere", async () => {
	const { mark, carried } = await markedOn("cmp_2");
	await store.pending.acknowledge({ actorId, operationId: "op_1" });
	await store.marks.transaction({ ...scope, comparisonId: "cmp_2" }, (marks) =>
		marks.put([carried]),
	);
	const off = ({ history, ...rest }: typeof mark) => ({
		...rest,
		history: [
			...history,
			{ kind: "unmarked" as const, operationId: "op_off", actorId, at: "2026-01-05T10:00:00Z" },
		],
	});
	const takeOff = vi.fn<TakeOff>(async () => [off(mark), off(carried)]);
	const unmark = { ...unmarkOf("op_off", mark.fileId), comparisonId: "cmp_2" };
	const pending = await store.pending.list();
	const read = (events: Array<ReviewEvent>, after: number) =>
		store.reviews.takeIn(
			scope,
			{ serviceReviewId: SERVICE, after, events, cursor: 2 },
			content,
			takeOff,
		);

	await read([at(1, markIt("op_1")), at(2, unmark)], 0);
	expect(takeOff).toHaveBeenCalledExactlyOnceWith([at(2, unmark)], {
		marks: [mark, carried],
		events: await eventsOf(),
	});
	expect([...(await marksAt(comparisonId)), ...(await marksAt("cmp_2"))]).toEqual([
		off(mark),
		off(carried),
	]);
	expect(await store.pending.list()).toEqual(pending);
	await read([at(1, markIt("op_1")), at(2, unmark)], 0);
	expect(takeOff).toHaveBeenCalledOnce();
});
