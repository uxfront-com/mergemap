import { createRepository, useHome } from "@mergemap/git/test-support";
import { applyBatch, filePatch, isComplete, memoryMarkStore } from "@mergemap/review";
import { beforeEach, expect, test } from "vitest";

import { answerTo, draftOf, temporaryStore } from "./test-support";

beforeEach(() => {
	useHome();
});

test("line limit: C9 the manifest and the diff agree, and a batch with the file is refused", async () => {
	const repository = createRepository();
	const base = repository.commit({ "big.txt": "a\n", "small.txt": "a\n" });
	const head = repository.commit({ "big.txt": "b\n".repeat(600_000), "small.txt": "b\n" }, base);
	const { snapshots } = await temporaryStore();
	const draft = await draftOf(repository, base, head);
	const { manifest } = await draft.finish(answerTo(draft), snapshots);
	const { files, comparison } = manifest;
	const big = files.find(({ newPath }) => newPath === "big.txt");
	const small = files.find(({ newPath }) => newPath === "small.txt");
	if (big === undefined || small === undefined) {
		throw new Error("The snapshot has to list both files.");
	}
	expect(big).toMatchObject({ patch: "truncated", coverage: "partial" });
	expect(big).not.toHaveProperty("changedLines");
	expect(await snapshots.patch(manifest.snapshotId, big.fileId)).toBeUndefined();
	const { content } = await filePatch(big, comparison.id, { text: async () => undefined });
	expect(content).toEqual({ kind: "unavailable", reason: big.patch });
	expect(isComplete(small)).toBe(true);
	const digest = `sha256:${"0".repeat(64)}`;
	const by = {
		reviewId: "r",
		reviewerId: "u",
		actorId: "u",
		operationId: "o",
		at: "2026-01-01T00:00:00Z",
	};
	const matches = [big, small].map(({ fileId }) => ({ fileId, occurrences: 1 }));
	const pattern = {
		id: "p",
		ruleId: "p",
		ruleVersion: "1",
		comparisonId: comparison.id,
		manifestDigest: digest,
		candidates: matches.map(({ fileId }) => fileId),
		matches,
		exceptions: [],
	};
	const result = await applyBatch(
		{ ...by, batchId: "b", manifestDigest: digest },
		{ pattern, files },
		memoryMarkStore(),
	);
	expect(result).toEqual({ ok: false, reason: "incomplete", fileIds: [big.fileId] });
});
