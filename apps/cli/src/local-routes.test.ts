import { files, madeUpReview, movedOn } from "@mergemap/api/made-up-review";
import type { Anchor, SnapshotManifest } from "@mergemap/contracts";
import { temporaryFolder } from "@mergemap/git/test-support";
import { openStore } from "@mergemap/sqlite";
import { expect, onTestFinished, test } from "vitest";

import { LOCAL, localHost } from "./local-host";
import { localRoutes } from "./local-routes";

/** The routes of a run, and a way to move its review on. */
async function routes() {
	const store = await openStore({
		directory: temporaryFolder(),
		accountId: LOCAL,
		workspaceId: LOCAL,
	});
	onTestFinished(() => store.close());
	const review = await madeUpReview();
	/** Makes a snapshot the review's latest one, as another run does. */
	const serve = async (manifest: SnapshotManifest) => {
		await store.snapshots.save(manifest, [], [], review.evidence);
		await store.reviews.setSnapshotId("rev_1", manifest.snapshotId, manifest.comparison);
	};
	await serve(review.manifest);
	const host = localHost(
		store,
		{
			text: async () => undefined,
			texts: async () => {},
			filesAt: async () => [],
			changes: async () => [],
			committedAt: async () => "2026-01-05T10:00:00Z",
		},
		{ ...review, behaviorChanges: [], patterns: [] },
		() => {},
	);
	const app = localRoutes({
		reviewId: "rev_1",
		snapshotId: review.manifest.snapshotId,
		latest: host.latest,
		open: host.open,
		notices: ["A notice."],
		citationProblems: ["A problem."],
		reviews: store.reviews,
		drafts: store.drafts,
		reached: () => {},
		sync: async () => ({ isSharing: false, signInNeeded: false, items: [] }),
		syncNow: async () => {},
	});
	const keep = (anchor: Anchor, body: string) =>
		app.request("/reviews/rev_1/drafts", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ anchor, body }),
		});
	return {
		review,
		keep,
		serve,
		/** Loses every saved snapshot, as `--clear-cache` does. */
		lose: () => store.snapshots.clear(),
		read: async (path: string, method = "GET") => (await app.request(path, { method })).json(),
	};
}

const anchorOn = ({ comparison, files: changed }: SnapshotManifest): Anchor => ({
	comparisonId: comparison.id,
	fileId: files.changed,
	blob: changed.find(({ fileId }) => fileId === files.changed)?.newBlob ?? "",
	state: "current",
	target: { kind: "file" },
});

test("follow: C24 a draft is kept on the comparison it was typed on, also once the review moved on", async () => {
	const { review, keep, serve, read } = await routes();
	const later = movedOn(review);
	const path = "src/changed.ts";
	const [own, next] = [anchorOn(review.manifest), anchorOn(later)];
	expect((await keep(own, "Before.")).status).toBe(204);
	expect((await keep(next, "Never had.")).status).toBe(400);

	await serve(later);

	expect(await read("/reviews/rev_1/drafts")).toEqual([{ anchor: own, body: "Before.", path }]);
	expect((await keep(own, "After.")).status).toBe(204);
	expect((await keep(next, "On the later one.")).status).toBe(204);
	expect(await read("/reviews/rev_1/drafts")).toEqual([
		{ anchor: own, body: "After.", path },
		{ anchor: next, body: "On the later one.", path },
	]);
});

test("follow: the page is told which snapshot the notices are about, and where the review is", async () => {
	const { review, serve, read } = await routes();
	const { snapshotId } = review.manifest;
	const launch = {
		reviewId: "rev_1",
		snapshotId,
		notices: ["A notice."],
		citationProblems: ["A problem."],
	};
	expect(await read("/launch")).toEqual(launch);
	expect(await read("/sync")).toMatchObject({ latest: { snapshotId, isCurrent: true } });

	const later = movedOn(review);
	await serve(later);
	expect(await read("/launch")).toEqual(launch);
	for (const method of ["GET", "POST"]) {
		expect(await read("/sync", method)).toMatchObject({
			isSharing: false,
			latest: { snapshotId: later.snapshotId, isCurrent: true },
		});
	}
});

test("carry: C12 a draft is kept on a comparison the review had, also back at the run's own", async () => {
	const { review, keep, serve, read } = await routes();
	const later = movedOn(review);
	await serve(later);
	await serve(review.manifest);

	expect((await keep(anchorOn(later), "On the later one.")).status).toBe(204);
	const never = { ...anchorOn(later), comparisonId: "cmp_never" };
	expect((await keep(never, "Never had.")).status).toBe(400);
	expect((await keep(anchorOn(review.manifest), "Here.")).status).toBe(204);
	expect(await read("/reviews/rev_1/drafts")).toHaveLength(2);
});

test("earlier: C11 a draft on an earlier comparison is checked against it, and refused once that's lost", async () => {
	const { review, keep, serve, lose, read } = await routes();
	const later = movedOn(review);
	const earlier = (id: string, head: string): SnapshotManifest => ({
		...later,
		snapshotId: `snap_${id}`,
		comparison: { ...later.comparison, id: `cmp_${id}`, head: head.repeat(40) },
	});
	const [kept, lost] = [earlier("kept", "e"), earlier("lost", "f")];
	for (const manifest of [kept, lost, later]) {
		await serve(manifest);
	}
	const anchor = anchorOn(kept);
	expect((await keep({ ...anchor, blob: "0".repeat(40) }, "No such text.")).status).toBe(400);
	expect((await keep(anchor, "Typed before.")).status).toBe(204);

	await lose();
	await serve(later);
	const refused = await keep(anchorOn(lost), "Typed after.");
	expect(refused.status).toBe(409);
	expect(await refused.json()).toMatchObject({ code: "conflict" });
	expect(await read("/reviews/rev_1/drafts")).toEqual([
		{ anchor, body: "Typed before.", path: "src/changed.ts" },
	]);
	// It can still be thrown away.
	expect((await keep(anchorOn(lost), "")).status).toBe(204);
});
