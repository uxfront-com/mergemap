import { files, madeUpReview, movedOn } from "@mergemap/api/made-up-review";
import type { Anchor, SnapshotManifest } from "@mergemap/contracts";
import { temporaryFolder } from "@mergemap/git/test-support";
import { openStore } from "@mergemap/sqlite";
import { expect, onTestFinished, test } from "vitest";

import { LOCAL } from "./local-host";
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
	let served = { manifest: review.manifest, isCurrent: true };
	const app = localRoutes({
		reviewId: "rev_1",
		snapshotId: review.manifest.snapshotId,
		latest: async () => ({
			comparison: {
				manifest: served.manifest,
				behaviorChanges: [],
				evidence: [],
				patterns: [],
				patch: async () => undefined,
			},
			isCurrent: served.isCurrent,
		}),
		notices: ["A notice."],
		citationProblems: ["A problem."],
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
		serve: (next: typeof served) => (served = next),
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

test("follow: C24 a draft goes to the comparison the review is at, and one on another is a conflict", async () => {
	const { review, keep, serve, read } = await routes();
	const later = movedOn(review);
	const [own, next] = [anchorOn(review.manifest), anchorOn(later)];
	expect((await keep(own, "Before.")).status).toBe(204);
	expect((await keep(next, "Never had.")).status).toBe(400);

	serve({ manifest: later, isCurrent: true });

	expect(await read("/reviews/rev_1/drafts")).toEqual([]);
	const refused = await keep(own, "After.");
	expect(refused.status).toBe(409);
	expect(await refused.json()).toMatchObject({ code: "conflict" });
	expect((await keep(next, "On the later one.")).status).toBe(204);
	expect(await read("/reviews/rev_1/drafts")).toEqual([
		{ anchor: next, body: "On the later one." },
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
	serve({ manifest: later, isCurrent: true });
	expect(await read("/launch")).toEqual(launch);
	for (const method of ["GET", "POST"]) {
		expect(await read("/sync", method)).toMatchObject({
			isSharing: false,
			latest: { snapshotId: later.snapshotId, isCurrent: true },
		});
	}
});
