import { expect, test } from "vitest";

import { markStoreCases } from "./mark-store-cases";
import { isActive, markFile } from "./marks";
import type { MarkRequest } from "./marks";
import { memoryMarkStore } from "./memory";
import { digestOf, fileChange } from "./test-support";

const scope = { reviewId: "rev_1", reviewerId: "user_1", comparisonId: "cmp_1" };
const manifest = digestOf("4");
const byHand = (operationId: string): MarkRequest & { contextDigest: string } => ({
	reviewId: scope.reviewId,
	reviewerId: scope.reviewerId,
	actorId: "user_1",
	operationId,
	at: "2026-01-05T10:00:00Z",
	contextDigest: digestOf("5"),
});

markStoreCases(async () => ({
	store: memoryMarkStore(),
	reviewId: "rev_1",
	reviewerId: "user_1",
	otherId: "user_2",
}));

test("a store in memory starts from the marks it is given, each in its own scope", async () => {
	const earlier = memoryMarkStore();
	const [first, second] = [fileChange("a"), fileChange("b")];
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
