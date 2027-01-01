import type {
	FileChange,
	Pattern,
	ReviewAction,
	ReviewEvent,
	ReviewMark,
} from "@mergemap/contracts";
import { expect, test } from "vitest";

import { applyBatch, isActive, markFile, undoBatch, unmarkFile } from "./marks";
import { memoryMarkStore } from "./memory";
import { notesOf } from "./notes";
import type { MarkStore } from "./ports";
import { inServiceOrder, lastSequenceOf, replayMarks } from "./replay";
import type { KnownEvent, MarkedContent } from "./replay";
import { digestOf, fileChange, objectId } from "./test-support";

const scope = { reviewId: "rev_1", reviewerId: "user_1", comparisonId: "cmp_1" };
const files = ["a", "b", "c"].map((name) => fileChange(name));
const groupOf = (names: Array<string>): Pattern => ({
	id: "pattern_1",
	ruleId: "rule_1",
	ruleVersion: "1",
	comparisonId: scope.comparisonId,
	manifestDigest: digestOf("7"),
	candidates: names.map((name) => `file_${name}`),
	matches: names.map((name) => ({ fileId: `file_${name}`, occurrences: 1 })),
	exceptions: [],
});
const content: MarkedContent = { files, patterns: [groupOf(["a", "b"])] };

const eventOf = (operationId: string, action: ReviewAction, sequence = 0): ReviewEvent => ({
	sequence,
	operationId,
	snapshotId: "snap_1",
	action,
	actorId: scope.reviewerId,
	reviewId: scope.reviewId,
	comparisonId: scope.comparisonId,
	at: `2026-01-05T10:00:${String(operationId.length).padStart(2, "0")}Z`,
});

const mark = (digit: string, name = "a"): ReviewAction => ({
	kind: "mark-file",
	fileId: `file_${name}`,
	contextDigest: digestOf(digit),
});
const unmark = (name = "a"): ReviewAction => ({ kind: "unmark-file", fileId: `file_${name}` });
const markGroup: ReviewAction = {
	kind: "mark-group",
	patternId: "pattern_1",
	manifestDigest: digestOf("7"),
};
const undoGroup = (batchId: string): ReviewAction => ({ kind: "undo-group", batchId });
const comment = (body: string): ReviewAction => ({
	kind: "add-comment",
	commentId: "comment_1",
	anchor: {
		comparisonId: scope.comparisonId,
		fileId: "file_a",
		blob: objectId("2"),
		state: "current",
		target: { kind: "file" },
	},
	body,
});
const removal: ReviewAction = { kind: "remove-comment", commentId: "comment_1" };
const decide = (decision: "approve" | "request-changes" | "comment"): ReviewAction => ({
	kind: "decide",
	decision,
	body: decision,
});
const finding = (kind: "resolve-finding" | "reopen-finding"): ReviewAction => ({
	kind,
	evidenceId: "ev_1",
});

/** What a side does as the reviewer acts there, with nothing of an order or a replay. */
async function apply(event: ReviewEvent, store: MarkStore): Promise<void> {
	const { reviewId, comparisonId, action, actorId, operationId, at } = event;
	const by = { reviewId, reviewerId: actorId, actorId, operationId, at };
	if (action.kind === "mark-file") {
		const file = files.find(({ fileId }) => fileId === action.fileId) as FileChange;
		await markFile({ ...by, contextDigest: action.contextDigest }, file, comparisonId, store);
	} else if (action.kind === "unmark-file") {
		await unmarkFile({ ...by, comparisonId, fileId: action.fileId }, store);
	} else if (action.kind === "mark-group") {
		const { manifestDigest } = action;
		const pattern = groupOf(["a", "b"]);
		await applyBatch({ ...by, batchId: operationId, manifestDigest }, { pattern, files }, store);
	} else if (action.kind === "undo-group") {
		await undoBatch({ ...by, comparisonId, batchId: action.batchId }, store);
	}
}

const byFile = (marks: Array<ReviewMark>) =>
	[...marks].sort((a, b) => (a.fileId < b.fileId ? -1 : 1));

/** One reviewer at two places: the service, and this machine, which sends and reads. */
function twoSides(given = content) {
	const hosted: Array<ReviewEvent> = [];
	const hostedStore = memoryMarkStore();
	let known: Array<KnownEvent> = [];
	let marks: Array<ReviewMark> = [];
	let cursor = 0;
	const there = async (operationId: string, action: ReviewAction) => {
		const event = eventOf(operationId, action, hosted.length + 1);
		hosted.push(event);
		await apply(event, hostedStore);
	};
	return {
		/** The reviewer acts on the hosted page. */
		there,
		/** The reviewer acts on the local page. */
		async here(operationId: string, action: ReviewAction) {
			const event = eventOf(operationId, action, known.length + 1);
			known.push({ event });
			const store = memoryMarkStore(marks);
			await apply(event, store);
			marks = store.marks(scope);
		},
		/** An action made here reaches the service. */
		async send(operationId: string) {
			const made = known.find(({ event }) => event.operationId === operationId);
			await there(operationId, made?.event.action as ReviewAction);
		},
		async read() {
			for (const event of hosted.slice(cursor)) {
				const { sequence: serviceSequence, operationId } = event;
				const isHere = known.some((it) => it.event.operationId === operationId);
				known = isHere
					? known.map((it) =>
							it.event.operationId === operationId ? { ...it, serviceSequence } : it,
						)
					: [...known, { event: { ...event, sequence: known.length + 1 }, serviceSequence }];
			}
			cursor = hosted.length;
			marks = await replayMarks(scope, inServiceOrder(known), marks, given);
		},
		sides: () => ({
			there: { marks: byFile(hostedStore.marks(scope)), notes: notesOf(hosted) },
			here: { marks: byFile(marks), notes: notesOf(inServiceOrder(known)) },
		}),
		isMarked: (name = "a") => {
			const fileId = `file_${name}`;
			const on = (all: Array<ReviewMark>) => all.some((it) => it.fileId === fileId && isActive(it));
			return { there: on(hostedStore.marks(scope)), here: on(marks) };
		},
	};
}

/** The actions on one thing, after what made it. Each is given the digit of its side. */
const things = {
	file: {
		first: markGroup,
		actions: {
			mark: (digit) => mark(digit),
			unmark: () => unmark(),
			"mark its group": () => markGroup,
			"undo its group": () => undoGroup("op_first"),
		},
	},
	"unmarked file": {
		first: unmark(),
		actions: {
			mark: (digit) => mark(digit),
			unmark: () => unmark(),
			"mark its group": () => markGroup,
		},
	},
	comment: {
		first: comment("Why?"),
		actions: { add: (digit) => comment(`Why ${digit}?`), remove: () => removal },
	},
	decision: {
		first: decide("comment"),
		actions: {
			approve: () => decide("approve"),
			"request changes": () => decide("request-changes"),
			comment: () => decide("comment"),
		},
	},
	finding: {
		first: finding("resolve-finding"),
		actions: {
			resolve: () => finding("resolve-finding"),
			reopen: () => finding("reopen-finding"),
		},
	},
} satisfies Record<
	string,
	{ first: ReviewAction; actions: Record<string, (digit: string) => ReviewAction> }
>;
const pairs = Object.entries(things).flatMap(([thing, { first, actions }]) =>
	Object.entries(actions).flatMap(([here, makeHere]) =>
		Object.entries(actions).map(([there, makeThere]) => ({
			thing,
			first,
			here,
			there,
			makeHere,
			makeThere,
		})),
	),
);
const orders = [
	"here, sent before the other",
	"here, sent after the other",
	"here after the other was read",
	"there, then here",
] as const;

test.each(pairs.flatMap((pair) => orders.map((order) => ({ ...pair, order }))))(
	"back: C22 $thing: $here here and $there there end the same: $order",
	async ({ first, makeHere, makeThere, order }) => {
		const { here, there, send, read, sides } = twoSides();
		await here("op_first", first);
		await send("op_first");
		await read();
		if (order === "here, sent before the other") {
			await here("op_here", makeHere("1"));
			await send("op_here");
			await there("op_there", makeThere("2"));
		} else if (order === "here, sent after the other") {
			await here("op_here", makeHere("1"));
			await there("op_there", makeThere("2"));
			await send("op_here");
		} else {
			await there("op_there", makeThere("2"));
			if (order === "here after the other was read") {
				await read();
			}
			await here("op_here", makeHere("1"));
			await send("op_here");
		}
		await read();

		expect(sides().here).toEqual(sides().there);
		// Reading it all again changes nothing.
		await read();
		expect(sides().here).toEqual(sides().there);
	},
);

test("back: C22 what was sent last counts on both sides, whenever it was made", async () => {
	const { here, there, send, read, sides, isMarked } = twoSides();
	await here("op_1", mark("1"));
	await here("op_2", decide("approve"));
	await there("op_3", unmark());
	await there("op_4", decide("request-changes"));
	await send("op_1");
	await send("op_2");
	await read();

	expect(isMarked()).toEqual({ there: true, here: true });
	expect(sides().here.notes.decision?.kind).toBe("approve");
	expect(sides().here).toEqual(sides().there);
});

test("back: C22 a group held back here covers nothing newer until it's sent, and then does on both sides", async () => {
	const { here, there, send, read, sides, isMarked } = twoSides();
	await here("op_group", markGroup);
	expect(isMarked()).toEqual({ there: false, here: true });
	await there("op_mark", mark("2"));
	await there("op_unmark", unmark());
	await read();
	expect(isMarked()).toEqual({ there: false, here: false });
	// The group's other file is only marked here.
	expect(isMarked("b")).toEqual({ there: false, here: true });

	await send("op_group");
	await read();
	expect(isMarked()).toEqual({ there: true, here: true });
	expect(sides().here).toEqual(sides().there);
});

test("back: C22 a group that isn't listed anymore marks the files its batch has here", async () => {
	const narrow = [fileChange("a", { patch: "truncated" }), ...files.slice(1)];
	for (const given of [
		{ files: narrow, patterns: [] },
		// Listed, though as another one than the reviewer saw.
		{ files: narrow, patterns: [{ ...groupOf(["c"]), manifestDigest: digestOf("8") }] },
	]) {
		const { here, there, send, read, sides } = twoSides(given);
		await here("op_group", markGroup);
		await send("op_group");
		await there("op_unmark", unmark());
		await read();
		expect(sides().here).toEqual(sides().there);
		expect(sides().here.marks.map(({ fileId }) => fileId)).toEqual(["file_a", "file_b"]);
	}
});

test("back: C22 a mark that no event tells of stays, and so does one on a file that isn't listed", async () => {
	const store = memoryMarkStore();
	await apply(eventOf("op_old", mark("1")), store);
	await apply(eventOf("op_gone", mark("1", "b")), store);
	const marks = store.marks(scope);
	const gone = { ...(marks[1] as ReviewMark), fileId: "file_gone" };
	const events = [
		eventOf("op_new", unmark(), 1),
		eventOf("op_gone", mark("1", "gone"), 2),
		eventOf("op_unknown", unmark("unknown"), 3),
	];

	const made = await replayMarks(scope, events, [marks[0] as ReviewMark, gone], content);

	expect(made).toContainEqual(gone);
	const [old] = made.filter(({ fileId }) => fileId === "file_a");
	expect(old?.history.map(({ kind, operationId }) => [kind, operationId])).toEqual([
		["marked", "op_old"],
		["unmarked", "op_new"],
	]);
	expect(await replayMarks(scope, events, made, content)).toEqual(made);
	expect(made).toHaveLength(2);
});

test("back: C22 marks are made from the reviewer's own events on the comparison alone", async () => {
	const own = eventOf("op_1", mark("1"), 1);
	const made = await replayMarks(
		scope,
		[
			own,
			{ ...eventOf("op_2", unmark(), 2), actorId: "user_2" },
			{ ...eventOf("op_3", unmark(), 3), comparisonId: "cmp_2" },
			eventOf("op_4", decide("approve"), 4),
		],
		[],
		content,
	);
	expect(made).toHaveLength(1);
	expect(made.every(isActive)).toBe(true);
});

test("back: C22 an event without a place comes right after the last one known when it was made", () => {
	const known: Array<KnownEvent> = [
		{ event: eventOf("op_before", unmark(), 1) },
		{ event: eventOf("op_seven", unmark(), 2), serviceSequence: 7 },
		{ event: eventOf("op_held", unmark(), 3) },
		{ event: eventOf("op_held_too", unmark(), 4) },
		{ event: eventOf("op_eight", unmark(), 5), serviceSequence: 8 },
		{ event: eventOf("op_three", unmark(), 6), serviceSequence: 3 },
	];
	const ordered = inServiceOrder(known);
	expect(ordered.map(({ operationId }) => operationId)).toEqual([
		"op_before",
		"op_three",
		"op_seven",
		"op_held",
		"op_held_too",
		"op_eight",
	]);
	expect(lastSequenceOf(ordered)).toBe(6);
	expect([inServiceOrder([]), lastSequenceOf([])]).toEqual([[], 0]);
});

/** What the reviewer did on another comparison of the review. */
const elsewhere = (operationId: string, action: ReviewAction): ReviewEvent => ({
	...eventOf(operationId, action),
	comparisonId: "cmp_0",
});
/** A mark here whose entries came from other comparisons, or were made here. */
const carried = (name: string, ...history: Array<["marked" | "unmarked", string]>): ReviewMark => ({
	...scope,
	fileId: `file_${name}`,
	patchDigest: digestOf("3"),
	contextDigest: digestOf("1"),
	operationId: history.filter(([kind]) => kind === "marked").at(-1)?.[1] ?? "",
	history: history.map(([kind, operationId]) => ({
		kind,
		operationId,
		actorId: scope.reviewerId,
		at: eventOf(operationId, unmark()).at,
	})),
});

test("carry: C5 a replay after a return keeps an unmark from another comparison, in its place", async () => {
	const returned = [carried("a", ["marked", "op_1"], ["unmarked", "op_22"])];
	const events = [eventOf("op_1", mark("1")), elsewhere("op_22", unmark())];
	expect(await replayMarks(scope, events, returned, content)).toEqual(returned);

	// What was done here since comes after it.
	const later = [...events, eventOf("op_333", mark("2"))];
	const [made] = await replayMarks(scope, later, returned, content);
	expect(made?.history.map(({ operationId }) => operationId)).toEqual(["op_1", "op_22", "op_333"]);
	expect(made && isActive(made)).toBe(true);
});

test("carry: C5 a replay doesn't mark an unmarked file again with the group marked over it", async () => {
	const events = [
		elsewhere("op_1", mark("1")),
		eventOf("op_22", markGroup),
		eventOf("op_333", unmark()),
	];
	const store = memoryMarkStore([carried("a", ["marked", "op_1"])]);
	for (const event of events.slice(1)) {
		await apply(event, store);
	}
	const marks = store.marks(scope);
	expect(marks.map((it) => it.history.map(({ operationId }) => operationId))).toEqual([
		["op_1", "op_333"],
		["op_22"],
	]);

	const made = await replayMarks(scope, events, marks, content);
	expect(made).toEqual(marks);
	expect(made.map(isActive)).toEqual([false, true]);
});

test("a replay adds no second unmark to a file that the service's order unmarked already", async () => {
	const held = [carried("a", ["marked", "op_1"], ["unmarked", "op_333"])];
	const events = [
		eventOf("op_1", mark("1")),
		eventOf("op_22", unmark()),
		elsewhere("op_333", unmark()),
	];
	const [made] = await replayMarks(scope, events, held, content);
	expect(made?.history.map(({ operationId }) => operationId)).toEqual(["op_1", "op_22"]);
});

test("a carried mark on a file that isn't listed stays, once", async () => {
	const held = [carried("gone", ["marked", "op_1"])];
	expect(await replayMarks(scope, [elsewhere("op_1", mark("1", "gone"))], held, content)).toEqual(
		held,
	);
});

test("late: C8 an entry that no event tells of keeps its place after the one before it", async () => {
	// The service marked it again on another comparison, which the log here has no event of.
	const held = [carried("a", ["marked", "op_1"], ["unmarked", "op_22"], ["marked", "op_there"])];
	for (const on of [eventOf, elsewhere]) {
		const events = [on("op_1", mark("1")), on("op_22", unmark())];
		expect(await replayMarks(scope, events, held, content)).toEqual(held);

		const later = [...events, eventOf("op_333", unmark())];
		const [made] = await replayMarks(scope, later, held, content);
		expect(made?.history.map(({ operationId }) => operationId)).toEqual([
			"op_1",
			"op_22",
			"op_there",
			"op_333",
		]);
		expect(made && isActive(made)).toBe(false);
	}
});
