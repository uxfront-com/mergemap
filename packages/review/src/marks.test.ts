import { validate } from "@mergemap/contracts";
import type { FileChange, Pattern } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { applyBatch, isActive, markFile, undoBatch } from "./marks";
import type { BatchRequest, MarkRequest } from "./marks";
import { memoryMarkStore } from "./memory";
import { digestOf, fileChange } from "./test-support";

const scope = { reviewId: "rev_1", reviewerId: "user_1", comparisonId: "cmp_1" };
const manifest = digestOf("4");

const request = (operationId: string, minute = 0): MarkRequest => ({
	reviewId: scope.reviewId,
	reviewerId: scope.reviewerId,
	actorId: "user_1",
	operationId,
	at: `2026-01-05T10:${String(minute).padStart(2, "0")}:00Z`,
});
const batch = (operationId: string, fields: Partial<BatchRequest> = {}): BatchRequest => ({
	...request(operationId, 1),
	batchId: "batch_1",
	manifestDigest: manifest,
	...fields,
});
const byHand = (operationId: string) => ({ ...request(operationId), contextDigest: digestOf("5") });
const undo = (operationId: string) => ({
	...request(operationId, 2),
	comparisonId: scope.comparisonId,
	batchId: "batch_1",
});

/** A pattern that matches every file given. */
function patternOf(files: Array<FileChange>) {
	return {
		files,
		pattern: {
			id: "cmp_1/rename-call",
			ruleId: "rename-call",
			ruleVersion: "1",
			comparisonId: scope.comparisonId,
			manifestDigest: manifest,
			candidates: files.map((file) => file.fileId),
			matches: files.map((file) => ({ fileId: file.fileId, occurrences: 1 })),
			exceptions: [],
		} satisfies Pattern,
	};
}

const filesOf = (count: number): Array<FileChange> =>
	Array.from({ length: count }, (_, index) => fileChange(String(index).padStart(3, "0")));

/** 131 matching files, the one in the middle already marked by hand. */
async function reviewOf131() {
	const store = memoryMarkStore();
	const current = patternOf(filesOf(131));
	const manual = current.files[65] ?? fileChange("none");
	await markFile(byHand("op_manual"), manual, scope.comparisonId, store);
	return { store, current, manual };
}

test("applyBatch inserts 130 marks for 131 matches and one manual mark", async () => {
	const { store, current, manual } = await reviewOf131();

	const result = await applyBatch(batch("op_batch"), current, store);

	expect(result.ok && result.inserted).toHaveLength(130);
	expect(result.ok && result.inserted.map((mark) => mark.fileId)).not.toContain(manual.fileId);
	expect(store.marks(scope).filter(isActive)).toHaveLength(131);
	expect(store.marks(scope).filter((mark) => mark.batchId === "batch_1")).toHaveLength(130);
});

test("undoBatch leaves exactly the manual mark", async () => {
	const { store, current, manual } = await reviewOf131();
	await applyBatch(batch("op_batch"), current, store);

	const { removed } = await undoBatch(undo("op_undo"), store);

	expect(removed).toHaveLength(130);
	const active = store.marks(scope).filter(isActive);
	expect(active).toHaveLength(1);
	expect(active[0]).toMatchObject({ fileId: manual.fileId, operationId: "op_manual" });
	expect(active[0]).not.toHaveProperty("batchId");
});

test("applyBatch refuses a stale manifest digest and asks for a new preview", async () => {
	const { store, current } = await reviewOf131();
	const before = store.marks(scope);

	const result = await applyBatch(
		batch("op_batch", { manifestDigest: digestOf("9") }),
		current,
		store,
	);

	expect(result).toEqual({ ok: false, reason: "stale-preview", fileIds: [] });
	expect(store.marks(scope)).toEqual(before);
});

test("applyBatch refuses a file with partial coverage", async () => {
	const store = memoryMarkStore();
	const files = filesOf(4);
	const current = patternOf(
		files.map((file, index) => (index === 2 ? { ...file, coverage: "partial" } : file)),
	);

	const result = await applyBatch(batch("op_batch"), current, store);

	expect(result).toEqual({ ok: false, reason: "incomplete", fileIds: ["file_002"] });
	expect(store.marks(scope)).toEqual([]);
});

test("applyBatch refuses a matched file with an incomplete patch or one that isn't in the files", async () => {
	const store = memoryMarkStore();
	const files = filesOf(4);
	// The pattern lists its matches backwards, and the refusal still names the files in order.
	const { pattern } = patternOf([...files].reverse());
	const truncated = files.flatMap((file, index) =>
		index === 0 ? [] : [index === 3 ? { ...file, patch: "truncated" as const } : file],
	);

	const result = await applyBatch(batch("op_batch"), { pattern, files: truncated }, store);

	expect(result).toEqual({ ok: false, reason: "incomplete", fileIds: ["file_000", "file_003"] });
	expect(store.marks(scope)).toEqual([]);
});

test("applyBatch writes marks the contract accepts", async () => {
	const { store, current } = await reviewOf131();
	await applyBatch(batch("op_batch"), current, store);
	await undoBatch(undo("op_undo"), store);
	await markFile(
		byHand("op_again"),
		current.files[0] ?? fileChange("none"),
		scope.comparisonId,
		store,
	);

	const marks = store.marks(scope);
	expect(marks).toHaveLength(131);
	for (const mark of marks) {
		expect(validate("review-mark", mark)).toEqual({ ok: true, value: mark });
	}
});

test("applyBatch builds a batch mark from the pattern and the file", async () => {
	const store = memoryMarkStore();
	const [file] = filesOf(1);

	const result = await applyBatch(batch("op_batch"), patternOf(filesOf(1)), store);

	expect(result).toEqual({
		ok: true,
		inserted: [
			{
				...scope,
				fileId: "file_000",
				patchDigest: file?.patchDigest,
				contextDigest: manifest,
				operationId: "op_batch",
				batchId: "batch_1",
				history: [
					{
						kind: "marked",
						operationId: "op_batch",
						batchId: "batch_1",
						actorId: "user_1",
						at: "2026-01-05T10:01:00Z",
					},
				],
			},
		],
	});
	expect(store.marks(scope)).toEqual(result.ok ? result.inserted : []);
});

test("applyBatch marks a file once when the pattern lists it twice", async () => {
	const store = memoryMarkStore();
	const { pattern, files } = patternOf(filesOf(2));
	const twice = { ...pattern, matches: [...pattern.matches, ...pattern.matches] };

	const result = await applyBatch(batch("op_batch"), { pattern: twice, files }, store);

	expect(result.ok && result.inserted.map((mark) => mark.fileId)).toEqual(["file_000", "file_001"]);
	expect(store.marks(scope).map((mark) => mark.history.length)).toEqual([1, 1]);
});

test("applyBatch marks a file again after its batch was undone, and keeps its history", async () => {
	const store = memoryMarkStore();
	const current = patternOf(filesOf(2));
	await applyBatch(batch("op_batch"), current, store);
	await undoBatch(undo("op_undo"), store);

	const result = await applyBatch(batch("op_second", { batchId: "batch_2" }), current, store);

	expect(result.ok && result.inserted).toHaveLength(2);
	expect(store.marks(scope).map((mark) => mark.history.map((event) => event.kind))).toEqual([
		["marked", "unmarked", "marked"],
		["marked", "unmarked", "marked"],
	]);
	expect(store.marks(scope).map((mark) => mark.batchId)).toEqual(["batch_2", "batch_2"]);
});

test("applyBatch, undoBatch and markFile write nothing for an operation they already ran", async () => {
	const { store, current, manual } = await reviewOf131();

	const first = await applyBatch(batch("op_batch"), current, store);
	const afterBatch = store.marks(scope);
	expect(await applyBatch(batch("op_batch"), current, store)).toEqual(first);
	// A retry is answered from the marks, even once the preview is stale.
	expect(
		await applyBatch(batch("op_batch", { manifestDigest: digestOf("9") }), current, store),
	).toEqual(first);
	expect(store.marks(scope)).toEqual(afterBatch);

	const again = await markFile(byHand("op_manual"), manual, scope.comparisonId, store);
	expect(again.history).toHaveLength(1);
	expect(store.marks(scope)).toEqual(afterBatch);

	const undone = await undoBatch(undo("op_undo"), store);
	const afterUndo = store.marks(scope);
	expect(await undoBatch(undo("op_undo"), store)).toEqual(undone);
	expect(store.marks(scope)).toEqual(afterUndo);
});

test("applyBatch repeats its first result after its batch was undone and marked again", async () => {
	const store = memoryMarkStore();
	const current = patternOf(filesOf(3));
	const [file = fileChange("none")] = current.files;
	const first = await applyBatch(batch("op_batch"), current, store);

	await undoBatch(undo("op_undo"), store);
	expect(await applyBatch(batch("op_batch"), current, store)).toEqual(first);
	await markFile(byHand("op_hand"), file, scope.comparisonId, store);
	const after = store.marks(scope);
	// A host may stamp the retry with a new time, and the first call's time stands.
	const later = batch("op_batch", { at: "2026-01-05T11:00:00Z" });
	expect(await applyBatch(later, current, store)).toEqual(first);
	expect(store.marks(scope)).toEqual(after);
});

test("undoBatch repeats its first result after a file was marked again by hand", async () => {
	const store = memoryMarkStore();
	const current = patternOf(filesOf(3));
	const [file = fileChange("none")] = current.files;
	await applyBatch(batch("op_batch"), current, store);
	const first = await undoBatch(undo("op_undo"), store);

	const mark = await markFile(byHand("op_hand"), file, scope.comparisonId, store);

	expect(await undoBatch(undo("op_undo"), store)).toEqual(first);
	expect(store.marks(scope).filter(isActive)).toEqual([mark]);
});

test("markFile repeats its first result after a batch marked the file again", async () => {
	const store = memoryMarkStore();
	const current = patternOf(filesOf(1));
	const [file = fileChange("none")] = current.files;
	await applyBatch(batch("op_batch"), current, store);
	const first = await markFile(byHand("op_hand"), file, scope.comparisonId, store);
	// Nothing unmarks a mark made by hand yet, so the store is given one that was.
	const event = {
		kind: "unmarked" as const,
		operationId: "op_x",
		actorId: "user_1",
		at: first.history[0]?.at ?? "",
	};
	await store.transaction(scope, (marks) =>
		marks.put([{ ...first, history: [...first.history, event] }]),
	);
	await applyBatch(batch("op_second", { batchId: "batch_2" }), current, store);

	expect(await markFile(byHand("op_hand"), file, scope.comparisonId, store)).toEqual(first);
	expect(store.marks(scope)[0]).toMatchObject({ operationId: "op_second", batchId: "batch_2" });
});

test("applyBatch and undoBatch give files by ID, on the first call and on a retry", async () => {
	const store = memoryMarkStore();
	const { pattern, files } = patternOf([...filesOf(3)].reverse());
	const ids = ["file_000", "file_001", "file_002"];
	const run = () => applyBatch(batch("op_batch"), { pattern, files }, store);

	for (const result of [await run(), await run()]) {
		expect(result.ok && result.inserted.map((mark) => mark.fileId)).toEqual(ids);
	}
	expect(await undoBatch(undo("op_undo"), store)).toEqual({ removed: ids });
	expect(await undoBatch(undo("op_undo"), store)).toEqual({ removed: ids });
});

test("undoBatch leaves a mark the reviewer made again by hand after the batch", async () => {
	const store = memoryMarkStore();
	const current = patternOf(filesOf(3));
	const [first] = current.files;
	await applyBatch(batch("op_batch"), current, store);

	const mark = await markFile(
		byHand("op_hand"),
		first ?? fileChange("none"),
		scope.comparisonId,
		store,
	);
	const { removed } = await undoBatch(undo("op_undo"), store);

	expect(mark).toMatchObject({ operationId: "op_hand", contextDigest: digestOf("5") });
	expect(mark).not.toHaveProperty("batchId");
	expect(mark.history.map((event) => event.batchId)).toEqual(["batch_1", undefined]);
	expect(removed).toEqual(["file_001", "file_002"]);
	expect(store.marks(scope).filter(isActive)).toEqual([mark]);
});

test("undoBatch leaves another batch's marks, and removes nothing for a batch it doesn't know", async () => {
	const store = memoryMarkStore();
	await applyBatch(batch("op_batch", { batchId: "batch_2" }), patternOf(filesOf(2)), store);

	expect(await undoBatch(undo("op_undo"), store)).toEqual({ removed: [] });
	expect(store.marks(scope).filter(isActive)).toHaveLength(2);
});

test("undoBatch removes nothing from a batch that is already undone", async () => {
	const store = memoryMarkStore();
	await applyBatch(batch("op_batch"), patternOf(filesOf(2)), store);
	await undoBatch(undo("op_undo"), store);

	expect(await undoBatch(undo("op_undo_again"), store)).toEqual({ removed: [] });
	expect(store.marks(scope).map((mark) => mark.history.length)).toEqual([2, 2]);
});

test("undoBatch keeps the mark's own operation and appends an unmarked event", async () => {
	const store = memoryMarkStore();
	await applyBatch(batch("op_batch"), patternOf(filesOf(1)), store);

	const { removed } = await undoBatch(undo("op_undo"), store);

	expect(removed).toEqual(["file_000"]);
	const [mark] = store.marks(scope);
	expect(mark).toMatchObject({ operationId: "op_batch", batchId: "batch_1" });
	expect(mark?.history.at(-1)).toEqual({
		kind: "unmarked",
		operationId: "op_undo",
		batchId: "batch_1",
		actorId: "user_1",
		at: "2026-01-05T10:02:00Z",
	});
	expect(store.marks(scope).some(isActive)).toBe(false);
});

test("applyBatch and undoBatch touch only their own reviewer's marks", async () => {
	const store = memoryMarkStore();
	const current = patternOf(filesOf(2));
	const other = { ...scope, reviewerId: "user_2" };
	await applyBatch({ ...batch("op_other"), reviewerId: "user_2" }, current, store);

	await applyBatch(batch("op_batch"), current, store);
	await undoBatch(undo("op_undo"), store);

	expect(store.marks(other).filter(isActive)).toHaveLength(2);
	expect(store.marks(scope).filter(isActive)).toHaveLength(0);
});

test("applyBatch writes nothing when its store fails part of the way", async () => {
	const store = memoryMarkStore();
	const failure = new Error("The disk is full.");
	const failing = {
		transaction: <T>(...[given, work]: Parameters<typeof store.transaction<T>>) =>
			store.transaction(given, async (marks) => {
				await work(marks);
				throw failure;
			}),
	};

	await expect(applyBatch(batch("op_batch"), patternOf(filesOf(3)), failing)).rejects.toBe(failure);
	expect(store.marks(scope)).toEqual([]);
});

test("a store in memory starts from the marks it is given, each in its own scope", async () => {
	const earlier = memoryMarkStore();
	const [first = fileChange("none"), second = fileChange("none")] = filesOf(2);
	const other = { ...byHand("op_other"), reviewerId: "user_2" };
	const mine = [
		await markFile(byHand("op_1"), first, scope.comparisonId, earlier),
		await markFile(byHand("op_2"), second, scope.comparisonId, earlier),
	];
	const theirs = await markFile(other, first, scope.comparisonId, earlier);

	const store = memoryMarkStore([...mine, theirs]);

	expect(store.marks(scope)).toEqual(mine);
	expect(store.marks({ ...scope, reviewerId: "user_2" })).toEqual([theirs]);
	expect(store.marks({ ...scope, comparisonId: "cmp_2" })).toEqual([]);
});

test("a transaction that throws leaves the marks a store started from", async () => {
	const mark = await markFile(
		byHand("op_1"),
		fileChange("a"),
		scope.comparisonId,
		memoryMarkStore(),
	);
	const store = memoryMarkStore([mark]);
	const failure = new Error("The disk is full.");

	const failing = store.transaction(scope, async (marks) => {
		await marks.put([
			{ ...mark, operationId: "op_2" },
			{ ...mark, fileId: "file_b" },
		]);
		throw failure;
	});

	await expect(failing).rejects.toBe(failure);
	expect(store.marks(scope)).toEqual([mark]);
});

test("a transaction runs after one that threw", async () => {
	const store = memoryMarkStore();
	const failing = store.transaction(scope, async () => {
		throw new Error("The disk is full.");
	});
	const next = applyBatch(batch("op_batch"), patternOf(filesOf(2)), store);

	await expect(failing).rejects.toThrow("The disk is full.");
	expect((await next).ok).toBe(true);
	expect(store.marks(scope)).toHaveLength(2);
});

test("two batches at once mark each file once", async () => {
	const store = memoryMarkStore();
	const current = patternOf(filesOf(20));

	const results = await Promise.all([
		applyBatch(batch("op_a", { batchId: "batch_a" }), current, store),
		applyBatch(batch("op_b", { batchId: "batch_b" }), current, store),
	]);

	expect(results.map((result) => result.ok && result.inserted.length)).toEqual([20, 0]);
	expect(store.marks(scope).every((mark) => mark.history.length === 1)).toBe(true);
});

test("isActive reads the last event, and a mark with no event is not active", () => {
	const mark = {
		...scope,
		fileId: "file_a",
		patchDigest: manifest,
		contextDigest: manifest,
		operationId: "op_1",
		history: [],
	};

	expect(isActive(mark)).toBe(false);
});
