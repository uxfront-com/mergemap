import { validate } from "@mergemap/contracts";
import type { FileChange, Pattern, ReviewMark } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { applyBatch, isActive, markFile, undoBatch, unmarkFile } from "./marks";
import type { BatchRequest, MarkRequest } from "./marks";
import type { MarkScope, MarkStore } from "./ports";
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
const unmark = (operationId: string, fileId: string) => ({
	...request(operationId, 3),
	comparisonId: scope.comparisonId,
	fileId,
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

/** Every mark in a scope, as a transaction lists them. */
const marksIn = (store: MarkStore, given: MarkScope = scope): Promise<Array<ReviewMark>> =>
	store.transaction(given, (marks) => marks.list());

/** 131 matching files, the one in the middle already marked by hand. */
async function reviewOf131(store: MarkStore) {
	const current = patternOf(filesOf(131));
	const manual = current.files[65] ?? fileChange("none");
	await markFile(byHand("op_manual"), manual, scope.comparisonId, store);
	return { current, manual };
}

/**
 * Registers the cases every mark store has to pass: batches, undo, retries and rollback.
 *
 * @param open Gives a store with no marks, once for each case.
 */
export function markStoreCases(open: () => Promise<MarkStore>): void {
	test("applyBatch inserts 130 marks for 131 matches and one manual mark", async () => {
		const store = await open();
		const { current, manual } = await reviewOf131(store);

		const result = await applyBatch(batch("op_batch"), current, store);

		expect(result.ok && result.inserted).toHaveLength(130);
		expect(result.ok && result.inserted.map((mark) => mark.fileId)).not.toContain(manual.fileId);
		expect((await marksIn(store)).filter(isActive)).toHaveLength(131);
		expect((await marksIn(store)).filter((mark) => mark.batchId === "batch_1")).toHaveLength(130);
	});

	test("undoBatch leaves exactly the manual mark", async () => {
		const store = await open();
		const { current, manual } = await reviewOf131(store);
		await applyBatch(batch("op_batch"), current, store);

		const { removed } = await undoBatch(undo("op_undo"), store);

		expect(removed).toHaveLength(130);
		const active = (await marksIn(store)).filter(isActive);
		expect(active).toHaveLength(1);
		expect(active[0]).toMatchObject({ fileId: manual.fileId, operationId: "op_manual" });
		expect(active[0]).not.toHaveProperty("batchId");
	});

	test("applyBatch refuses a stale manifest digest and asks for a new preview", async () => {
		const store = await open();
		const { current } = await reviewOf131(store);
		const before = await marksIn(store);

		const result = await applyBatch(
			batch("op_batch", { manifestDigest: digestOf("9") }),
			current,
			store,
		);

		expect(result).toEqual({ ok: false, reason: "stale-preview", fileIds: [] });
		expect(await marksIn(store)).toEqual(before);
	});

	test("applyBatch refuses a file with partial coverage", async () => {
		const store = await open();
		const files = filesOf(4);
		const current = patternOf(
			files.map((file, index) => (index === 2 ? { ...file, coverage: "partial" } : file)),
		);

		const result = await applyBatch(batch("op_batch"), current, store);

		expect(result).toEqual({ ok: false, reason: "incomplete", fileIds: ["file_002"] });
		expect(await marksIn(store)).toEqual([]);
	});

	test("applyBatch refuses a matched file with an incomplete patch or one that isn't in the files", async () => {
		const store = await open();
		const files = filesOf(4);
		// The pattern lists its matches backwards, and the refusal still names the files in order.
		const { pattern } = patternOf([...files].reverse());
		const truncated = files.flatMap((file, index) =>
			index === 0 ? [] : [index === 3 ? { ...file, patch: "truncated" as const } : file],
		);

		const result = await applyBatch(batch("op_batch"), { pattern, files: truncated }, store);

		expect(result).toEqual({ ok: false, reason: "incomplete", fileIds: ["file_000", "file_003"] });
		expect(await marksIn(store)).toEqual([]);
	});

	test("applyBatch writes marks the contract accepts", async () => {
		const store = await open();
		const { current } = await reviewOf131(store);
		await applyBatch(batch("op_batch"), current, store);
		await undoBatch(undo("op_undo"), store);
		await markFile(
			byHand("op_again"),
			current.files[0] ?? fileChange("none"),
			scope.comparisonId,
			store,
		);

		const marks = await marksIn(store);
		expect(marks).toHaveLength(131);
		for (const mark of marks) {
			expect(validate("review-mark", mark)).toEqual({ ok: true, value: mark });
		}
	});

	test("applyBatch builds a batch mark from the pattern and the file", async () => {
		const store = await open();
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
		expect(await marksIn(store)).toEqual(result.ok ? result.inserted : []);
	});

	test("applyBatch marks a file once when the pattern lists it twice", async () => {
		const store = await open();
		const { pattern, files } = patternOf(filesOf(2));
		const twice = { ...pattern, matches: [...pattern.matches, ...pattern.matches] };

		const result = await applyBatch(batch("op_batch"), { pattern: twice, files }, store);

		expect(result.ok && result.inserted.map((mark) => mark.fileId)).toEqual([
			"file_000",
			"file_001",
		]);
		expect((await marksIn(store)).map((mark) => mark.history.length)).toEqual([1, 1]);
	});

	test("applyBatch marks a file again after its batch was undone, and keeps its history", async () => {
		const store = await open();
		const current = patternOf(filesOf(2));
		await applyBatch(batch("op_batch"), current, store);
		await undoBatch(undo("op_undo"), store);

		const result = await applyBatch(batch("op_second", { batchId: "batch_2" }), current, store);

		expect(result.ok && result.inserted).toHaveLength(2);
		expect((await marksIn(store)).map((mark) => mark.history.map((event) => event.kind))).toEqual([
			["marked", "unmarked", "marked"],
			["marked", "unmarked", "marked"],
		]);
		expect((await marksIn(store)).map((mark) => mark.batchId)).toEqual(["batch_2", "batch_2"]);
	});

	test("applyBatch, undoBatch and markFile write nothing for an operation they already ran", async () => {
		const store = await open();
		const { current, manual } = await reviewOf131(store);

		const first = await applyBatch(batch("op_batch"), current, store);
		const afterBatch = await marksIn(store);
		expect(await applyBatch(batch("op_batch"), current, store)).toEqual(first);
		// A retry is answered from the marks, even once the preview is stale.
		expect(
			await applyBatch(batch("op_batch", { manifestDigest: digestOf("9") }), current, store),
		).toEqual(first);
		expect(await marksIn(store)).toEqual(afterBatch);

		const again = await markFile(byHand("op_manual"), manual, scope.comparisonId, store);
		expect(again.history).toHaveLength(1);
		expect(await marksIn(store)).toEqual(afterBatch);

		const undone = await undoBatch(undo("op_undo"), store);
		const afterUndo = await marksIn(store);
		expect(await undoBatch(undo("op_undo"), store)).toEqual(undone);
		expect(await marksIn(store)).toEqual(afterUndo);
	});

	test("applyBatch repeats its first result after its batch was undone and marked again", async () => {
		const store = await open();
		const current = patternOf(filesOf(3));
		const [file = fileChange("none")] = current.files;
		const first = await applyBatch(batch("op_batch"), current, store);

		await undoBatch(undo("op_undo"), store);
		expect(await applyBatch(batch("op_batch"), current, store)).toEqual(first);
		await markFile(byHand("op_hand"), file, scope.comparisonId, store);
		const after = await marksIn(store);
		// A host may stamp the retry with a new time, and the first call's time stands.
		const later = batch("op_batch", { at: "2026-01-05T11:00:00Z" });
		expect(await applyBatch(later, current, store)).toEqual(first);
		expect(await marksIn(store)).toEqual(after);
	});

	test("undoBatch repeats its first result after a file was marked again by hand", async () => {
		const store = await open();
		const current = patternOf(filesOf(3));
		const [file = fileChange("none")] = current.files;
		await applyBatch(batch("op_batch"), current, store);
		const first = await undoBatch(undo("op_undo"), store);

		const mark = await markFile(byHand("op_hand"), file, scope.comparisonId, store);

		expect(await undoBatch(undo("op_undo"), store)).toEqual(first);
		expect((await marksIn(store)).filter(isActive)).toEqual([mark]);
	});

	test("markFile repeats its first result after a batch marked the file again", async () => {
		const store = await open();
		const current = patternOf(filesOf(1));
		const [file = fileChange("none")] = current.files;
		await applyBatch(batch("op_batch"), current, store);
		const first = await markFile(byHand("op_hand"), file, scope.comparisonId, store);
		await unmarkFile(unmark("op_x", file.fileId), store);
		await applyBatch(batch("op_second", { batchId: "batch_2" }), current, store);

		expect(await markFile(byHand("op_hand"), file, scope.comparisonId, store)).toEqual(first);
		expect((await marksIn(store))[0]).toMatchObject({
			operationId: "op_second",
			batchId: "batch_2",
		});
	});

	test("applyBatch and undoBatch give files by ID, on the first call and on a retry", async () => {
		const store = await open();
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
		const store = await open();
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
		expect((await marksIn(store)).filter(isActive)).toEqual([mark]);
	});

	test("undoBatch leaves another batch's marks, and removes nothing for a batch it doesn't know", async () => {
		const store = await open();
		await applyBatch(batch("op_batch", { batchId: "batch_2" }), patternOf(filesOf(2)), store);

		expect(await undoBatch(undo("op_undo"), store)).toEqual({ removed: [] });
		expect((await marksIn(store)).filter(isActive)).toHaveLength(2);
	});

	test("undoBatch removes nothing from a batch that is already undone", async () => {
		const store = await open();
		await applyBatch(batch("op_batch"), patternOf(filesOf(2)), store);
		await undoBatch(undo("op_undo"), store);

		expect(await undoBatch(undo("op_undo_again"), store)).toEqual({ removed: [] });
		expect((await marksIn(store)).map((mark) => mark.history.length)).toEqual([2, 2]);
	});

	test("undoBatch keeps the mark's own operation and appends an unmarked event", async () => {
		const store = await open();
		await applyBatch(batch("op_batch"), patternOf(filesOf(1)), store);

		const { removed } = await undoBatch(undo("op_undo"), store);

		expect(removed).toEqual(["file_000"]);
		const [mark] = await marksIn(store);
		expect(mark).toMatchObject({ operationId: "op_batch", batchId: "batch_1" });
		expect(mark?.history.at(-1)).toEqual({
			kind: "unmarked",
			operationId: "op_undo",
			batchId: "batch_1",
			actorId: "user_1",
			at: "2026-01-05T10:02:00Z",
		});
		expect((await marksIn(store)).some(isActive)).toBe(false);
	});

	test("unmarkFile takes off a mark made by hand, and appends an unmarked event", async () => {
		const store = await open();
		const mark = await markFile(byHand("op_hand"), fileChange("a"), scope.comparisonId, store);

		expect(await unmarkFile(unmark("op_unmark", "file_a"), store)).toEqual({ removed: ["file_a"] });

		const event = {
			kind: "unmarked",
			operationId: "op_unmark",
			actorId: "user_1",
			at: "2026-01-05T10:03:00Z",
		};
		const after = await marksIn(store);
		expect(after).toEqual([{ ...mark, history: [...mark.history, event] }]);
		expect(after.some(isActive)).toBe(false);
		expect(validate("review-mark", after[0]).ok).toBe(true);
	});

	test("unmarkFile takes off one mark of a batch, and undoing the batch later skips it", async () => {
		const store = await open();
		await applyBatch(batch("op_batch"), patternOf(filesOf(3)), store);

		expect(await unmarkFile(unmark("op_unmark", "file_001"), store)).toEqual({
			removed: ["file_001"],
		});
		expect((await marksIn(store)).filter(isActive).map((mark) => mark.fileId)).toEqual([
			"file_000",
			"file_002",
		]);

		expect(await undoBatch(undo("op_undo"), store)).toEqual({ removed: ["file_000", "file_002"] });
		expect((await marksIn(store)).map((mark) => mark.history.length)).toEqual([2, 2, 2]);
	});

	test("unmarkFile repeats its first answer and writes nothing, even once the file is marked again", async () => {
		const store = await open();
		const file = fileChange("a");
		await markFile(byHand("op_1"), file, scope.comparisonId, store);
		const first = await unmarkFile(unmark("op_unmark", file.fileId), store);
		expect(await unmarkFile(unmark("op_unmark", file.fileId), store)).toEqual(first);

		const again = await markFile(byHand("op_2"), file, scope.comparisonId, store);

		expect(await unmarkFile(unmark("op_unmark", file.fileId), store)).toEqual(first);
		expect(await marksIn(store)).toEqual([again]);
		expect(isActive(again)).toBe(true);
	});

	test("unmarkFile removes nothing from a file with no active mark, and writes nothing", async () => {
		const store = await open();
		const file = fileChange("a");
		expect(await unmarkFile(unmark("op_1", file.fileId), store)).toEqual({ removed: [] });
		expect(await marksIn(store)).toEqual([]);

		await markFile(byHand("op_2"), file, scope.comparisonId, store);
		await unmarkFile(unmark("op_3", file.fileId), store);
		const before = await marksIn(store);
		expect(await unmarkFile(unmark("op_4", file.fileId), store)).toEqual({ removed: [] });
		expect(await marksIn(store)).toEqual(before);
	});

	test("unmarkFile touches only its own reviewer's mark", async () => {
		const store = await open();
		const file = fileChange("a");
		const theirs = { ...byHand("op_theirs"), reviewerId: "user_2" };
		const other = await markFile(theirs, file, scope.comparisonId, store);
		await markFile(byHand("op_mine"), file, scope.comparisonId, store);

		await unmarkFile(unmark("op_unmark", file.fileId), store);

		expect((await marksIn(store)).some(isActive)).toBe(false);
		expect(await marksIn(store, { ...scope, reviewerId: "user_2" })).toEqual([other]);
	});

	test("two calls of unmarkFile at once unmark the file once", async () => {
		const store = await open();
		await markFile(byHand("op_hand"), fileChange("a"), scope.comparisonId, store);

		const results = await Promise.all([
			unmarkFile(unmark("op_a", "file_a"), store),
			unmarkFile(unmark("op_b", "file_a"), store),
		]);

		expect(results).toEqual([{ removed: ["file_a"] }, { removed: [] }]);
		expect((await marksIn(store))[0]?.history).toHaveLength(2);
	});

	test("applyBatch and undoBatch touch only their own reviewer's marks", async () => {
		const store = await open();
		const current = patternOf(filesOf(2));
		const other = { ...scope, reviewerId: "user_2" };
		await applyBatch({ ...batch("op_other"), reviewerId: "user_2" }, current, store);

		await applyBatch(batch("op_batch"), current, store);
		await undoBatch(undo("op_undo"), store);

		expect((await marksIn(store, other)).filter(isActive)).toHaveLength(2);
		expect((await marksIn(store)).filter(isActive)).toHaveLength(0);
	});

	test("applyBatch writes nothing when its store fails part of the way", async () => {
		const store = await open();
		const failure = new Error("The disk is full.");
		const failing = {
			transaction: <T>(...[given, work]: Parameters<typeof store.transaction<T>>) =>
				store.transaction(given, async (marks) => {
					await work(marks);
					throw failure;
				}),
		};

		await expect(applyBatch(batch("op_batch"), patternOf(filesOf(3)), failing)).rejects.toBe(
			failure,
		);
		expect(await marksIn(store)).toEqual([]);
	});

	test("a transaction that throws leaves the marks the store had", async () => {
		const store = await open();
		const mark = await markFile(byHand("op_1"), fileChange("a"), scope.comparisonId, store);
		const failure = new Error("The disk is full.");

		const failing = store.transaction(scope, async (marks) => {
			await marks.put([
				{ ...mark, operationId: "op_2" },
				{ ...mark, fileId: "file_b" },
			]);
			throw failure;
		});

		await expect(failing).rejects.toBe(failure);
		expect(await marksIn(store)).toEqual([mark]);
	});

	test("a transaction runs after one that threw", async () => {
		const store = await open();
		const failing = store.transaction(scope, async () => {
			throw new Error("The disk is full.");
		});
		const next = applyBatch(batch("op_batch"), patternOf(filesOf(2)), store);

		await expect(failing).rejects.toThrow("The disk is full.");
		expect((await next).ok).toBe(true);
		expect(await marksIn(store)).toHaveLength(2);
	});

	test("two batches at once mark each file once", async () => {
		const store = await open();
		const current = patternOf(filesOf(20));

		const results = await Promise.all([
			applyBatch(batch("op_a", { batchId: "batch_a" }), current, store),
			applyBatch(batch("op_b", { batchId: "batch_b" }), current, store),
		]);

		expect(results.map((result) => result.ok && result.inserted.length)).toEqual([20, 0]);
		expect((await marksIn(store)).every((mark) => mark.history.length === 1)).toBe(true);
	});
}
