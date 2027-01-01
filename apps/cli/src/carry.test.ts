import { reviewRoutes } from "@mergemap/api";
import type { ReviewAnswer } from "@mergemap/api";
import { blobs, files, madeUpReview, movedOn, pushedOn } from "@mergemap/api/made-up-review";
import { IncompatibleSchemaVersionError } from "@mergemap/contracts";
import type { ReviewAction, ReviewEvent, ReviewMark, SnapshotManifest } from "@mergemap/contracts";
import { temporaryFolder } from "@mergemap/git/test-support";
import { behaviorDigest, isActive, patchDigest } from "@mergemap/review";
import { openStore, StoreError } from "@mergemap/sqlite";
import type { LocalStore } from "@mergemap/sqlite";
import { Hono } from "hono";
import { expect, onTestFinished, test } from "vitest";

import { moveReview, notCarried, takeOffOn } from "./carry";
import { LOCAL, localHost } from "./local-host";

const reviewId = "rev_1";
const contextDigest = await behaviorDigest([]);
const markOf = (fileId: string): ReviewAction => ({ kind: "mark-file", fileId, contextDigest });
const approve: ReviewAction = { kind: "decide", decision: "approve", body: "" };

const noRepository: Parameters<typeof localHost>[1] = {
	text: async () => undefined,
	texts: async () => {},
	filesAt: async () => [],
	changes: async () => [],
	committedAt: async () => "2026-01-05T10:00:00Z",
};

/** A review on a real store, which each run opens on a manifest of its own. */
async function reviewed() {
	const directory = temporaryFolder();
	const store = await openStore({ directory, accountId: LOCAL, workspaceId: LOCAL });
	onTestFinished(() => store.close());
	const review = await madeUpReview();
	const said: Array<string> = [];
	let operations = 0;

	/** What a run does once it has its analysis. */
	async function run(manifest: SnapshotManifest, sources: Partial<LocalStore> = {}) {
		await store.snapshots.save(manifest, [], [], review.evidence);
		const opened = { manifest, behaviorChanges: [], patterns: [] };
		await moveReview({ ...store, ...sources }, reviewId, opened, (line) => said.push(line));
		const { title, evidence } = review;
		const host = localHost(store, noRepository, { reviewId, title, evidence, ...opened }, () => {});
		const app = new Hono().route("/", reviewRoutes(host));
		return {
			async act(action: ReviewAction) {
				operations += 1;
				const { snapshotId } = manifest;
				const response = await app.request(`/reviews/${reviewId}/events`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ operationId: `op_${operations}`, snapshotId, action }),
				});
				expect(response.status).toBe(201);
			},
			async shown(comparisonId = manifest.comparison.id): Promise<ReviewAnswer> {
				return (await app.request(`/reviews/${reviewId}?comparison=${comparisonId}`)).json();
			},
		};
	}
	return { store, review, said, run };
}
const markedIn = ({ marks }: ReviewAnswer) =>
	marks.flatMap((mark) => (isActive(mark) ? [mark.fileId] : []));

test("carry: C8 a decision on an earlier head is none on the latest one, whose marks carried", async () => {
	const { review, run } = await reviewed();
	const first = await run(review.manifest);
	await first.act(markOf(files.changed));
	await first.act(approve);
	expect((await first.shown()).decision).toMatchObject({ kind: "approve" });

	const second = await run(movedOn(review));

	const latest = await second.shown();
	expect(latest.decision).toBeUndefined();
	expect(markedIn(latest)).toEqual([files.changed]);
	// It's still the reviewer's on the one it was made on, which stays the one they reviewed.
	const earlier = await second.shown(review.manifest.comparison.id);
	expect(earlier.decision).toMatchObject({ kind: "approve" });
	expect(latest.history?.reviewedId).toBe(review.manifest.comparison.id);
	await second.act(approve);
	expect((await second.shown()).decision).toMatchObject({ kind: "approve" });
});

test("carry: C9 marks carry onto the latest comparison, and the earlier one and the unsent work stay", async () => {
	const { store, review, said, run } = await reviewed();
	const first = await run(review.manifest);
	await first.act(markOf(files.changed));
	await first.act(markOf(files.lost));
	const earlierId = review.manifest.comparison.id;
	const { marks } = await first.shown();
	const pending = await store.pending.list();

	const second = await run(await pushedOn(review));

	expect(markedIn(await second.shown())).toEqual([files.lost]);
	expect((await second.shown(earlierId)).marks).toEqual(marks);
	expect(await store.pending.list()).toEqual(pending);
	expect(said).toEqual([]);
});

test("carry: C9 opening the same comparison again adds no mark, also as another snapshot", async () => {
	const { store, review, said, run } = await reviewed();
	const later = movedOn(review);
	await (await run(review.manifest)).act(markOf(files.changed));
	const { marks } = await (await run(later)).shown();
	expect(marks).toHaveLength(1);
	const pending = await store.pending.list();

	expect((await (await run(later)).shown()).marks).toEqual(marks);
	const again = { ...later, snapshotId: "snap_again" };
	expect((await (await run(again)).shown()).marks).toEqual(marks);
	// Its snapshot is gone, and nothing was left behind.
	await store.snapshots.clear();
	expect((await (await run(later)).shown()).marks).toEqual(marks);
	expect(await store.pending.list()).toEqual(pending);
	expect(said).toEqual([]);
});

test("a carried mark can be taken off, and stays off when the review goes back and on", async () => {
	const { review, run } = await reviewed();
	const later = movedOn(review);
	await (await run(review.manifest)).act(markOf(files.changed));
	const second = await run(later);
	await second.act({ kind: "unmark-file", fileId: files.changed });
	for (const manifest of [review.manifest, later, review.manifest]) {
		expect(markedIn(await (await run(manifest)).shown())).toEqual([]);
	}
});

test("marks that stay behind are told of once, and only when there are some", async () => {
	const { store, review, said, run } = await reviewed();
	const first = await run(review.manifest);
	await store.snapshots.clear();
	await run(movedOn(review));
	expect(said).toEqual([]);

	await run(review.manifest);
	await first.act(markOf(files.changed));
	await first.act({ kind: "unmark-file", fileId: files.changed });
	await store.snapshots.clear();
	await run(movedOn(review));
	expect(said).toEqual([]);

	await run(review.manifest);
	await first.act(markOf(files.changed));
	await store.snapshots.clear();
	expect((await (await run(movedOn(review))).shown()).marks).toEqual([]);
	expect(said).toEqual([notCarried]);
});

test("a snapshot of another version leaves the marks behind, and a store that fails moves nothing", async () => {
	const { store, review, said, run } = await reviewed();
	await (await run(review.manifest)).act(markOf(files.changed));
	const failing = (error: Error) => ({
		snapshots: { ...store.snapshots, manifest: () => Promise.reject(error) },
	});
	const broken = new Error("The disk is gone.");
	await expect(run(movedOn(review), failing(broken))).rejects.toBe(broken);
	expect(await store.reviews.snapshotId(reviewId)).toBe(review.manifest.snapshotId);
	expect(said).toEqual([]);

	await run(movedOn(review), failing(new IncompatibleSchemaVersionError("99.0.0")));
	await run(review.manifest, failing(new StoreError("invalid-record", "It can't be used.")));
	expect(await store.reviews.snapshotId(reviewId)).toBe(review.manifest.snapshotId);
	expect(said).toEqual([notCarried]);
});

test("a file that changes and changes back is open, unless the review returns to the same commit", async () => {
	const { review, run } = await reviewed();
	await (await run(review.manifest)).act(markOf(files.changed));
	await run(await pushedOn(review));
	const [changed] = review.manifest.files;
	expect(changed?.newBlob).toBe(blobs.changedNew);
	expect(changed?.patchDigest).toBe(changed && (await patchDigest(changed)));
	const third = { ...review.manifest.comparison, id: "cmp_3", head: "e".repeat(40) };
	const reverted = { ...review.manifest, snapshotId: "snap_3", comparison: third };
	expect(markedIn(await (await run(reverted)).shown())).toEqual([]);
	expect(markedIn(await (await run(review.manifest)).shown())).toEqual([files.changed]);
});

test("a log that doesn't say which comparison it left still tells of marks that stay behind", async () => {
	const { store, review, said, run } = await reviewed();
	const reviews: LocalStore["reviews"] = {
		...store.reviews,
		setSnapshotId: (id, snapshotId, comparison, carrier) =>
			store.reviews.setSnapshotId(
				id,
				snapshotId,
				comparison,
				carrier && {
					...carrier,
					carry: ({ comparisonId: _comparisonId, ...left }) => carrier.carry(left),
				},
			),
	};
	await (await run(review.manifest)).act(markOf(files.changed));
	await store.snapshots.clear();
	const again = await run(review.manifest, { reviews });
	expect(markedIn(await again.shown())).toEqual([files.changed]);
	expect(said).toEqual([]);

	await store.snapshots.clear();
	await run(movedOn(review), { reviews });
	expect(said).toEqual([notCarried]);
});

test("late: C8 an unmark from there takes off its own file, and not a newer mark with no event here", async () => {
	const { manifest } = await madeUpReview();
	const at = "2026-01-05T10:00:00Z";
	const markBy = (operationId: string, fileId: string): ReviewMark => ({
		reviewId,
		reviewerId: LOCAL,
		comparisonId: manifest.comparison.id,
		fileId,
		patchDigest: `sha256:${"3".repeat(64)}`,
		contextDigest,
		operationId,
		history: [{ kind: "marked", operationId, actorId: LOCAL, at }],
	});
	const unmarkBy = (operationId: string, fileId: string): ReviewEvent => ({
		sequence: 1,
		operationId,
		snapshotId: "snap_0",
		action: { kind: "unmark-file", fileId },
		actorId: LOCAL,
		reviewId,
		comparisonId: "cmp_0",
		at,
	});
	// The first was unmarked and marked again there, and only the unmark is in the log.
	const marks = [markBy("op_there", files.changed), markBy("op_old", files.lost)];
	const added = unmarkBy("op_new", files.lost);
	const events = [unmarkBy("op_known", files.changed), added];
	const takeOff = takeOffOn(reviewId, { manifest, behaviorChanges: [], patterns: [] });

	const off = await takeOff([added], { marks, events });

	expect(off.map((mark) => [mark.fileId, isActive(mark)])).toEqual([[files.lost, false]]);
});

test("late: C8 a mark that arrives after its unmark comes off", async () => {
	const { manifest } = await madeUpReview();
	const by = { actorId: LOCAL, at: "2026-01-05T10:00:00Z" };
	const on = { ...by, reviewId, snapshotId: "snap_0" };
	const comparisonId = manifest.comparison.id;
	const mark: ReviewMark = {
		reviewId,
		reviewerId: LOCAL,
		comparisonId,
		fileId: files.changed,
		patchDigest: `sha256:${"3".repeat(64)}`,
		contextDigest,
		operationId: "op_mark",
		history: [{ ...by, kind: "marked", operationId: "op_mark" }],
	};
	const unmark: ReviewAction = { kind: "unmark-file", fileId: files.changed };
	const events: Array<ReviewEvent> = [
		{ ...on, sequence: 1, operationId: "op_mark", comparisonId, action: markOf(files.changed) },
		{ ...on, sequence: 2, operationId: "op_unmark", comparisonId: "cmp_0", action: unmark },
	];
	const takeOff = takeOffOn(reviewId, { manifest, behaviorChanges: [], patterns: [] });

	const off = await takeOff([], { marks: [mark], events });

	expect(off.map(isActive)).toEqual([false]);
});
