import { validate } from "@mergemap/contracts";
import type { FileChange, Pattern, ReviewMark } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { applyBatch, isActive, markFile, undoBatch, unmarkFile } from "./marks";
import type { BatchRequest, MarkRequest } from "./marks";
import type { MarkScope, MarkStore } from "./ports";
import { digestOf, fileChange } from "./test-support";

const comparisonId = "cmp_1";
const manifest = digestOf("4");

/** What the cases run on. The IDs are the caller's, since a store may refuse one it doesn't know. */
export interface MarkStoreSetup {
	/** A store with no marks. */
	store: MarkStore;
	reviewId: string;
	/** Whose marks the cases make. */
	reviewerId: string;
	/** Another reviewer of the same review. */
	otherId: string;
}

/** A pattern that matches every file given. */
function patternOf(files: Array<FileChange>) {
	return {
		files,
		pattern: {
			id: "cmp_1/rename-call",
			ruleId: "rename-call",
			ruleVersion: "1",
			comparisonId,
			manifestDigest: manifest,
			candidates: files.map((file) => file.fileId),
			matches: files.map((file) => ({ fileId: file.fileId, occurrences: 1 })),
			exceptions: [],
		} satisfies Pattern,
	};
}

const filesOf = (count: number): Array<FileChange> =>
	Array.from({ length: count }, (_, index) => fileChange(String(index).padStart(3, "0")));

/** What the cases ask of one store, as its reviewer. */
function callsOn({ store, reviewId, reviewerId, otherId }: MarkStoreSetup) {
	const scope = { reviewId, reviewerId, comparisonId };
	const request = (operationId: string, minute = 0): MarkRequest => ({
		reviewId,
		reviewerId,
		actorId: reviewerId,
		operationId,
		at: `2026-01-05T10:${String(minute).padStart(2, "0")}:00Z`,
	});
	const byHand = (operationId: string) => ({
		...request(operationId),
		contextDigest: digestOf("5"),
	});
	return {
		store,
		scope,
		otherId,
		byHand,
		batch: (operationId: string, fields: Partial<BatchRequest> = {}): BatchRequest => ({
			...request(operationId, 1),
			batchId: "batch_1",
			manifestDigest: manifest,
			...fields,
		}),
		undo: (operationId: string) => ({
			...request(operationId, 2),
			comparisonId,
			batchId: "batch_1",
		}),
		unmark: (operationId: string, fileId: string) => ({
			...request(operationId, 3),
			comparisonId,
			fileId,
		}),
		/** Every mark in a scope, as a transaction lists them. */
		marksIn: (given: MarkScope = scope): Promise<Array<ReviewMark>> =>
			store.transaction(given, (marks) => marks.list()),
		/** 131 matching files, the one in the middle already marked by hand. */
		async reviewOf131() {
			const current = patternOf(filesOf(131));
			const manual = current.files[65] ?? fileChange("none");
			await markFile(byHand("op_manual"), manual, comparisonId, store);
			return { current, manual };
		},
	};
}

/**
 * Registers the cases every mark store has to pass: batches, undo, retries and rollback.
 *
 * @param open Gives a store with no marks, once for each case.
 */
export function markStoreCases(open: () => Promise<MarkStoreSetup>): void {
	const opened = async () => callsOn(await open());

	test("applyBatch inserts 130 marks for 131 matches and one manual mark", async () => {
		const { store, batch, marksIn, reviewOf131 } = await opened();
		const { current, manual } = await reviewOf131();

		const result = await applyBatch(batch("op_batch"), current, store);

		expect(result.ok && result.inserted).toHaveLength(130);
		expect(result.ok && result.inserted.map((mark) => mark.fileId)).not.toContain(manual.fileId);
		expect((await marksIn()).filter(isActive)).toHaveLength(131);
		expect((await marksIn()).filter((mark) => mark.batchId === "batch_1")).toHaveLength(130);
	});

	test("undoBatch leaves exactly the manual mark", async () => {
		const { store, batch, undo, marksIn, reviewOf131 } = await opened();
		const { current, manual } = await reviewOf131();
		await applyBatch(batch("op_batch"), current, store);

		const { removed } = await undoBatch(undo("op_undo"), store);

		expect(removed).toHaveLength(130);
		const active = (await marksIn()).filter(isActive);
		expect(active).toHaveLength(1);
		expect(active[0]).toMatchObject({ fileId: manual.fileId, operationId: "op_manual" });
		expect(active[0]).not.toHaveProperty("batchId");
	});

	test("applyBatch refuses a stale manifest digest and asks for a new preview", async () => {
		const { store, batch, marksIn, reviewOf131 } = await opened();
		const { current } = await reviewOf131();
		const before = await marksIn();

		const result = await applyBatch(
			batch("op_batch", { manifestDigest: digestOf("9") }),
			current,
			store,
		);

		expect(result).toEqual({ ok: false, reason: "stale-preview", fileIds: [] });
		expect(await marksIn()).toEqual(before);
	});

	test("applyBatch refuses a file with partial coverage", async () => {
		const { store, batch, marksIn } = await opened();
		const files = filesOf(4);
		const current = patternOf(
			files.map((file, index) => (index === 2 ? { ...file, coverage: "partial" } : file)),
		);

		const result = await applyBatch(batch("op_batch"), current, store);

		expect(result).toEqual({ ok: false, reason: "incomplete", fileIds: ["file_002"] });
		expect(await marksIn()).toEqual([]);
	});

	test("applyBatch refuses a matched file with an incomplete patch or one that isn't in the files", async () => {
		const { store, batch, marksIn } = await opened();
		const files = filesOf(4);
		// The pattern lists its matches backwards, and the refusal still names the files in order.
		const { pattern } = patternOf([...files].reverse());
		const truncated = files.flatMap((file, index) =>
			index === 0 ? [] : [index === 3 ? { ...file, patch: "truncated" as const } : file],
		);

		const result = await applyBatch(batch("op_batch"), { pattern, files: truncated }, store);

		expect(result).toEqual({ ok: false, reason: "incomplete", fileIds: ["file_000", "file_003"] });
		expect(await marksIn()).toEqual([]);
	});

	test("applyBatch writes marks the contract accepts", async () => {
		const { store, byHand, batch, undo, marksIn, reviewOf131 } = await opened();
		const { current } = await reviewOf131();
		await applyBatch(batch("op_batch"), current, store);
		await undoBatch(undo("op_undo"), store);
		await markFile(byHand("op_again"), current.files[0] ?? fileChange("none"), comparisonId, store);

		const marks = await marksIn();
		expect(marks).toHaveLength(131);
		for (const mark of marks) {
			expect(validate("review-mark", mark)).toEqual({ ok: true, value: mark });
		}
	});

	test("applyBatch builds a batch mark from the pattern and the file", async () => {
		const { store, scope, batch, marksIn } = await opened();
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
							actorId: scope.reviewerId,
							at: "2026-01-05T10:01:00Z",
						},
					],
				},
			],
		});
		expect(await marksIn()).toEqual(result.ok ? result.inserted : []);
	});

	test("applyBatch marks a file once when the pattern lists it twice", async () => {
		const { store, batch, marksIn } = await opened();
		const { pattern, files } = patternOf(filesOf(2));
		const twice = { ...pattern, matches: [...pattern.matches, ...pattern.matches] };

		const result = await applyBatch(batch("op_batch"), { pattern: twice, files }, store);

		expect(result.ok && result.inserted.map((mark) => mark.fileId)).toEqual([
			"file_000",
			"file_001",
		]);
		expect((await marksIn()).map((mark) => mark.history.length)).toEqual([1, 1]);
	});

	test("applyBatch marks a file again after its batch was undone, and keeps its history", async () => {
		const { store, batch, undo, marksIn } = await opened();
		const current = patternOf(filesOf(2));
		await applyBatch(batch("op_batch"), current, store);
		await undoBatch(undo("op_undo"), store);

		const result = await applyBatch(batch("op_second", { batchId: "batch_2" }), current, store);

		expect(result.ok && result.inserted).toHaveLength(2);
		expect((await marksIn()).map((mark) => mark.history.map((event) => event.kind))).toEqual([
			["marked", "unmarked", "marked"],
			["marked", "unmarked", "marked"],
		]);
		expect((await marksIn()).map((mark) => mark.batchId)).toEqual(["batch_2", "batch_2"]);
	});

	test("applyBatch, undoBatch and markFile write nothing for an operation they already ran", async () => {
		const { store, byHand, batch, undo, marksIn, reviewOf131 } = await opened();
		const { current, manual } = await reviewOf131();

		const first = await applyBatch(batch("op_batch"), current, store);
		const afterBatch = await marksIn();
		expect(await applyBatch(batch("op_batch"), current, store)).toEqual(first);
		// A retry is answered from the marks, even once the preview is stale.
		expect(
			await applyBatch(batch("op_batch", { manifestDigest: digestOf("9") }), current, store),
		).toEqual(first);
		expect(await marksIn()).toEqual(afterBatch);

		const again = await markFile(byHand("op_manual"), manual, comparisonId, store);
		expect(again.history).toHaveLength(1);
		expect(await marksIn()).toEqual(afterBatch);

		const undone = await undoBatch(undo("op_undo"), store);
		const afterUndo = await marksIn();
		expect(await undoBatch(undo("op_undo"), store)).toEqual(undone);
		expect(await marksIn()).toEqual(afterUndo);
	});

	test("applyBatch repeats its first result after its batch was undone and marked again", async () => {
		const { store, byHand, batch, undo, marksIn } = await opened();
		const current = patternOf(filesOf(3));
		const [file = fileChange("none")] = current.files;
		const first = await applyBatch(batch("op_batch"), current, store);

		await undoBatch(undo("op_undo"), store);
		expect(await applyBatch(batch("op_batch"), current, store)).toEqual(first);
		await markFile(byHand("op_hand"), file, comparisonId, store);
		const after = await marksIn();
		// A host may stamp the retry with a new time, and the first call's time stands.
		const later = batch("op_batch", { at: "2026-01-05T11:00:00Z" });
		expect(await applyBatch(later, current, store)).toEqual(first);
		expect(await marksIn()).toEqual(after);
	});

	test("undoBatch repeats its first result after a file was marked again by hand", async () => {
		const { store, byHand, batch, undo, marksIn } = await opened();
		const current = patternOf(filesOf(3));
		const [file = fileChange("none")] = current.files;
		await applyBatch(batch("op_batch"), current, store);
		const first = await undoBatch(undo("op_undo"), store);

		const mark = await markFile(byHand("op_hand"), file, comparisonId, store);

		expect(await undoBatch(undo("op_undo"), store)).toEqual(first);
		expect((await marksIn()).filter(isActive)).toEqual([mark]);
	});

	test("markFile repeats its first result after a batch marked the file again", async () => {
		const { store, byHand, batch, unmark, marksIn } = await opened();
		const current = patternOf(filesOf(1));
		const [file = fileChange("none")] = current.files;
		await applyBatch(batch("op_batch"), current, store);
		const first = await markFile(byHand("op_hand"), file, comparisonId, store);
		await unmarkFile(unmark("op_x", file.fileId), store);
		await applyBatch(batch("op_second", { batchId: "batch_2" }), current, store);

		expect(await markFile(byHand("op_hand"), file, comparisonId, store)).toEqual(first);
		expect((await marksIn())[0]).toMatchObject({
			operationId: "op_second",
			batchId: "batch_2",
		});
	});

	test("applyBatch and undoBatch give files by ID, on the first call and on a retry", async () => {
		const { store, batch, undo } = await opened();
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
		const { store, byHand, batch, undo, marksIn } = await opened();
		const current = patternOf(filesOf(3));
		const [first] = current.files;
		await applyBatch(batch("op_batch"), current, store);

		const mark = await markFile(
			byHand("op_hand"),
			first ?? fileChange("none"),
			comparisonId,
			store,
		);
		const { removed } = await undoBatch(undo("op_undo"), store);

		expect(mark).toMatchObject({ operationId: "op_hand", contextDigest: digestOf("5") });
		expect(mark).not.toHaveProperty("batchId");
		expect(mark.history.map((event) => event.batchId)).toEqual(["batch_1", undefined]);
		expect(removed).toEqual(["file_001", "file_002"]);
		expect((await marksIn()).filter(isActive)).toEqual([mark]);
	});

	test("undoBatch leaves another batch's marks, and removes nothing for a batch it doesn't know", async () => {
		const { store, batch, undo, marksIn } = await opened();
		await applyBatch(batch("op_batch", { batchId: "batch_2" }), patternOf(filesOf(2)), store);

		expect(await undoBatch(undo("op_undo"), store)).toEqual({ removed: [] });
		expect((await marksIn()).filter(isActive)).toHaveLength(2);
	});

	test("undoBatch removes nothing from a batch that is already undone", async () => {
		const { store, batch, undo, marksIn } = await opened();
		await applyBatch(batch("op_batch"), patternOf(filesOf(2)), store);
		await undoBatch(undo("op_undo"), store);

		expect(await undoBatch(undo("op_undo_again"), store)).toEqual({ removed: [] });
		expect((await marksIn()).map((mark) => mark.history.length)).toEqual([2, 2]);
	});

	test("undoBatch keeps the mark's own operation and appends an unmarked event", async () => {
		const { store, scope, batch, undo, marksIn } = await opened();
		await applyBatch(batch("op_batch"), patternOf(filesOf(1)), store);

		const { removed } = await undoBatch(undo("op_undo"), store);

		expect(removed).toEqual(["file_000"]);
		const [mark] = await marksIn();
		expect(mark).toMatchObject({ operationId: "op_batch", batchId: "batch_1" });
		expect(mark?.history.at(-1)).toEqual({
			kind: "unmarked",
			operationId: "op_undo",
			batchId: "batch_1",
			actorId: scope.reviewerId,
			at: "2026-01-05T10:02:00Z",
		});
		expect((await marksIn()).some(isActive)).toBe(false);
	});

	test("unmarkFile takes off a mark made by hand, and appends an unmarked event", async () => {
		const { store, scope, byHand, unmark, marksIn } = await opened();
		const mark = await markFile(byHand("op_hand"), fileChange("a"), comparisonId, store);

		expect(await unmarkFile(unmark("op_unmark", "file_a"), store)).toEqual({ removed: ["file_a"] });

		const event = {
			kind: "unmarked",
			operationId: "op_unmark",
			actorId: scope.reviewerId,
			at: "2026-01-05T10:03:00Z",
		};
		const after = await marksIn();
		expect(after).toEqual([{ ...mark, history: [...mark.history, event] }]);
		expect(after.some(isActive)).toBe(false);
		expect(validate("review-mark", after[0]).ok).toBe(true);
	});

	test("unmarkFile takes off one mark of a batch, and undoing the batch later skips it", async () => {
		const { store, batch, undo, unmark, marksIn } = await opened();
		await applyBatch(batch("op_batch"), patternOf(filesOf(3)), store);

		expect(await unmarkFile(unmark("op_unmark", "file_001"), store)).toEqual({
			removed: ["file_001"],
		});
		expect((await marksIn()).filter(isActive).map((mark) => mark.fileId)).toEqual([
			"file_000",
			"file_002",
		]);

		expect(await undoBatch(undo("op_undo"), store)).toEqual({ removed: ["file_000", "file_002"] });
		expect((await marksIn()).map((mark) => mark.history.length)).toEqual([2, 2, 2]);
	});

	test("unmarkFile repeats its first answer and writes nothing, even once the file is marked again", async () => {
		const { store, byHand, unmark, marksIn } = await opened();
		const file = fileChange("a");
		await markFile(byHand("op_1"), file, comparisonId, store);
		const first = await unmarkFile(unmark("op_unmark", file.fileId), store);
		expect(await unmarkFile(unmark("op_unmark", file.fileId), store)).toEqual(first);

		const again = await markFile(byHand("op_2"), file, comparisonId, store);

		expect(await unmarkFile(unmark("op_unmark", file.fileId), store)).toEqual(first);
		expect(await marksIn()).toEqual([again]);
		expect(isActive(again)).toBe(true);
	});

	test("unmarkFile removes nothing from a file with no active mark, and writes nothing", async () => {
		const { store, byHand, unmark, marksIn } = await opened();
		const file = fileChange("a");
		expect(await unmarkFile(unmark("op_1", file.fileId), store)).toEqual({ removed: [] });
		expect(await marksIn()).toEqual([]);

		await markFile(byHand("op_2"), file, comparisonId, store);
		await unmarkFile(unmark("op_3", file.fileId), store);
		const before = await marksIn();
		expect(await unmarkFile(unmark("op_4", file.fileId), store)).toEqual({ removed: [] });
		expect(await marksIn()).toEqual(before);
	});

	test("unmarkFile touches only its own reviewer's mark", async () => {
		const { store, scope, otherId, byHand, unmark, marksIn } = await opened();
		const file = fileChange("a");
		const theirs = { ...byHand("op_theirs"), reviewerId: otherId };
		const other = await markFile(theirs, file, comparisonId, store);
		await markFile(byHand("op_mine"), file, comparisonId, store);

		await unmarkFile(unmark("op_unmark", file.fileId), store);

		expect((await marksIn()).some(isActive)).toBe(false);
		expect(await marksIn({ ...scope, reviewerId: otherId })).toEqual([other]);
	});

	test("two calls of unmarkFile at once unmark the file once", async () => {
		const { store, byHand, unmark, marksIn } = await opened();
		await markFile(byHand("op_hand"), fileChange("a"), comparisonId, store);

		const results = await Promise.all([
			unmarkFile(unmark("op_a", "file_a"), store),
			unmarkFile(unmark("op_b", "file_a"), store),
		]);

		// Either one may win.
		expect(results.map(({ removed }) => removed).sort()).toEqual([[], ["file_a"]]);
		expect((await marksIn())[0]?.history).toHaveLength(2);
	});

	test("applyBatch and undoBatch touch only their own reviewer's marks", async () => {
		const { store, scope, otherId, batch, undo, marksIn } = await opened();
		const current = patternOf(filesOf(2));
		const other = { ...scope, reviewerId: otherId };
		await applyBatch({ ...batch("op_other"), reviewerId: otherId }, current, store);

		await applyBatch(batch("op_batch"), current, store);
		await undoBatch(undo("op_undo"), store);

		expect((await marksIn(other)).filter(isActive)).toHaveLength(2);
		expect((await marksIn()).filter(isActive)).toHaveLength(0);
	});

	test("applyBatch writes nothing when its store fails part of the way", async () => {
		const { store, batch, marksIn } = await opened();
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
		expect(await marksIn()).toEqual([]);
	});

	test("a transaction that throws leaves the marks the store had", async () => {
		const { store, scope, byHand, marksIn } = await opened();
		const mark = await markFile(byHand("op_1"), fileChange("a"), comparisonId, store);
		const failure = new Error("The disk is full.");

		const failing = store.transaction(scope, async (marks) => {
			await marks.put([
				{ ...mark, operationId: "op_2" },
				{ ...mark, fileId: "file_b" },
			]);
			throw failure;
		});

		await expect(failing).rejects.toBe(failure);
		expect(await marksIn()).toEqual([mark]);
	});

	test("a transaction runs after one that threw", async () => {
		const { store, scope, batch, marksIn } = await opened();
		const failing = store.transaction(scope, async () => {
			throw new Error("The disk is full.");
		});
		const next = applyBatch(batch("op_batch"), patternOf(filesOf(2)), store);

		await expect(failing).rejects.toThrow("The disk is full.");
		expect((await next).ok).toBe(true);
		expect(await marksIn()).toHaveLength(2);
	});

	test("two batches at once mark each file once", async () => {
		const { store, batch, marksIn } = await opened();
		const current = patternOf(filesOf(20));

		const results = await Promise.all([
			applyBatch(batch("op_a", { batchId: "batch_a" }), current, store),
			applyBatch(batch("op_b", { batchId: "batch_b" }), current, store),
		]);

		// Either one may win.
		expect(results.map((result) => result.ok && result.inserted.length).sort()).toEqual([0, 20]);
		expect((await marksIn()).every((mark) => mark.history.length === 1)).toBe(true);
	});
}
