import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { reviewRoutes } from "@mergemap/api";
import type { ReviewHost } from "@mergemap/api";
import { groupHostCases, historyHostCases, hostCases } from "@mergemap/api/host-cases";
import { blobs, files, madeUpReview, movedOn } from "@mergemap/api/made-up-review";
import type { MadeUpReview } from "@mergemap/api/made-up-review";
import type { BehaviorChange, FileChange, Pattern, SnapshotManifest } from "@mergemap/contracts";
import type { ListedFile } from "@mergemap/git";
import { patchDigest } from "@mergemap/review";
import { openStore } from "@mergemap/sqlite";
import type { LocalStore } from "@mergemap/sqlite";
import { Hono } from "hono";
import { expect, onTestFinished, test } from "vitest";

import { LOCAL, localHost } from "./local-host";

async function temporaryStore(): Promise<LocalStore> {
	const directory = mkdtempSync(join(tmpdir(), "mergemap-cli-"));
	const store = await openStore({ directory, accountId: LOCAL, workspaceId: LOCAL });
	onTestFinished(async () => {
		await store.close();
		rmSync(directory, { recursive: true, force: true });
	});
	return store;
}

const behaviorChange = (proposedText: string): BehaviorChange => ({
	id: "bc_1",
	entity: { kind: "file", id: files.changed },
	sectionId: ":intro",
	baseText: null,
	proposedText,
	origin: "authored",
	evidenceIds: [],
	verification: "unverified",
	anchors: [],
});

/** Saves a snapshot and makes it the review's current one, as a run does. */
async function save(
	store: LocalStore,
	{ reviewId, patches, evidence }: MadeUpReview,
	manifest: SnapshotManifest,
): Promise<void> {
	const texts = patches.map((patch) => ({ fileId: patch.fileId, text: JSON.stringify(patch) }));
	await store.snapshots.save(manifest, texts, [], evidence);
	await store.reviews.setSnapshotId(reviewId, manifest.snapshotId, manifest.comparison);
}

type Sources = Parameters<typeof localHost>[1];

const noRepository: Sources = {
	text: async () => undefined,
	texts: async () => {},
	filesAt: async () => [],
	changes: async () => [],
	committedAt: async () => "2026-01-05T10:00:00Z",
};

/** The files on one side of some changes, by path. */
const filesOn = (from: Array<FileChange>, side: "old" | "new") =>
	from.flatMap((file) => {
		const [path, blob, mode] = [file[`${side}Path`], file[`${side}Blob`], file[`${side}Mode`]];
		return path === null || blob === null || mode === null
			? []
			: [[path, { path, blob, mode, size: 1 }] as const];
	});

/** A repository with the head of each of these manifests, all of them from one base. */
function repositoryOf(
	{ texts }: Pick<MadeUpReview, "texts">,
	manifests: Map<string, SnapshotManifest>,
): Sources {
	const treeOf = (commit: string): Map<string, ListedFile> => {
		const listed = [...manifests.values()].flatMap(({ files: changed }) => changed);
		const own = manifests.get(commit)?.files ?? [];
		return new Map([...filesOn(listed, "old"), ...filesOn(own, "new")]);
	};
	return {
		...noRepository,
		text: async (blob) => texts[blob],
		async texts(wanted, receive) {
			for (const blob of wanted) {
				receive(blob, texts[blob]);
			}
		},
		filesAt: async (commit) => [...treeOf(commit).values()],
		async changes({ base, head }) {
			const [before, after] = [treeOf(base), treeOf(head)];
			const edited = [...after.values()].flatMap((file) => {
				const old = before.get(file.path);
				return old === undefined || old.blob === file.blob ? [] : [{ old, file }];
			});
			return Promise.all(
				edited.map(async ({ old, file }) => {
					const change = {
						oldPath: old.path,
						oldBlob: old.blob,
						oldMode: old.mode,
						newPath: file.path,
						newBlob: file.blob,
						newMode: file.mode,
					};
					const isText = texts[file.blob] !== undefined;
					return {
						...change,
						status: "modified" as const,
						patch: isText ? ("complete" as const) : ("binary" as const),
						patchDigest: await patchDigest(change),
						coverage: isText ? ("complete" as const) : ("partial" as const),
					};
				}),
			);
		},
	};
}

async function setup(review: MadeUpReview & { patterns?: Array<Pattern> }) {
	const store = await temporaryStore();
	const manifests = new Map([[review.manifest.comparison.head, review.manifest]]);
	const sources = repositoryOf(review, manifests);
	let current = review.manifest;
	const { reviewId, title, evidence, patterns = [] } = review;
	const openAt = (manifest: SnapshotManifest) =>
		localHost(
			store,
			sources,
			{ reviewId, title, manifest, behaviorChanges: [], evidence, patterns },
			() => {},
		);
	await save(store, review, review.manifest);
	/** The host of the latest run. */
	let latest = openAt(review.manifest);
	const host: ReviewHost<{ id: typeof LOCAL }> = {
		viewer: (context) => latest.viewer(context),
		review: (viewer, id, asked) => latest.review(viewer, id, asked),
		events: (viewer, id, after) => latest.events(viewer, id, after),
		snapshot: (viewer, id, snapshotId, asked) => latest.snapshot(viewer, id, snapshotId, asked),
		transaction: (viewer, id, work) => latest.transaction(viewer, id, work),
		report: () => {},
	};
	return {
		store,
		first: latest,
		host,
		reviewId,
		reviewer: { id: LOCAL, headers: {} },
		/** What another run does once the head has moved. */
		async move(manifest: SnapshotManifest) {
			manifests.set(manifest.comparison.head, manifest);
			current = manifest;
			await save(store, review, manifest);
			latest = openAt(manifest);
		},
		/** What a run finds after `--clear-cache`: only the snapshot it has just made. */
		async lose(snapshotId: string) {
			expect(snapshotId).not.toBe(current.snapshotId);
			await store.snapshots.clear();
			await save(store, review, current);
			latest = openAt(current);
		},
	};
}

hostCases(setup);
historyHostCases(setup);
groupHostCases(setup);

test("C12: a page of an older run gets a conflict, whichever snapshot it names", async () => {
	const review = await madeUpReview();
	const { first, store, move } = await setup(review);
	const older = new Hono().route("/api/v1", reviewRoutes(first));
	const send = (operationId: string, snapshotId: string) =>
		older.request("/api/v1/reviews/rev_1/events", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				operationId,
				snapshotId,
				action: { kind: "decide", decision: "approve", body: "" },
			}),
		});
	expect((await send("op_1", "snap_1")).status).toBe(201);
	await move(movedOn(review));

	for (const snapshotId of ["snap_1", "snap_2"]) {
		const response = await send("op_2", snapshotId);
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ code: "conflict" });
	}
	// What it wrote before still answers a repeat.
	expect((await send("op_1", "snap_1")).status).toBe(200);
	expect((await store.pending.list()).actions).toHaveLength(1);
});

test("C17 the command knows no pull request, and says that it can't read the checks", async () => {
	const { host } = await setup(await madeUpReview());

	const held = await host.review({ id: LOCAL }, "rev_1");

	expect(held).toMatchObject({ checks: null, commits: null });
	expect(held).not.toHaveProperty("pullRequest");
});

test("C10: the host has only the snapshot and the blobs of the review it opened", async () => {
	const review = await madeUpReview();
	const { host, store } = await setup(review);
	const other = { ...movedOn(review), snapshotId: "snap_other" };
	await save(store, { ...review, reviewId: "rev_other" }, other);
	const viewer = { id: LOCAL } as const;
	review.texts["e".repeat(40)] = "a blob of the repository, in no file of the review";

	expect(await host.review(viewer, "rev_other")).toBeUndefined();
	expect(await host.events(viewer, "rev_other", 0)).toBeUndefined();
	expect(await host.snapshot(viewer, "rev_1", "snap_other")).toBeUndefined();
	expect(await host.snapshot(viewer, "rev_other", "snap_other")).toBeUndefined();
	expect(await host.snapshot(viewer, "rev_other", "snap_1")).toBeUndefined();
	expect(await host.transaction(viewer, "rev_other", async () => "ran")).toBeUndefined();
	const held = await host.snapshot(viewer, "rev_1", "snap_1");
	expect(await held?.text(blobs.changedNew)).toBe(review.texts[blobs.changedNew]);
	expect(await held?.text(blobs.unchanged)).toBe(review.texts[blobs.unchanged]);
	expect(await held?.text("e".repeat(40))).toBeUndefined();
	expect(await held?.patch(files.lost)).toBeUndefined();
});

test("the review has the behavior changes and the findings of the snapshot the run opened", async () => {
	const review = await madeUpReview();
	const { store } = await setup(review);
	const { reviewId, title, manifest, evidence } = review;
	const change = behaviorChange("The new text.");
	const host = localHost(
		store,
		noRepository,
		{ reviewId, title, manifest, behaviorChanges: [change], evidence, patterns: [] },
		() => {},
	);
	const held = await host.review({ id: LOCAL }, reviewId);
	expect(held?.behaviorChanges).toEqual([change]);
	expect(evidence).toHaveLength(1);
	expect(held?.evidence).toEqual(evidence);
});

test("C13: a saved patch that the contract refuses is answered like one that was lost", async () => {
	const review = await madeUpReview();
	const { host, store } = await setup(review);
	const later = movedOn(review);
	await store.snapshots.save(later, [{ fileId: files.changed, text: '{"rows":"/home/me"}' }]);
	const { reviewId, title } = review;
	const reports: Array<unknown> = [];
	const opened = localHost(
		store,
		noRepository,
		{ reviewId, title, manifest: later, behaviorChanges: [], evidence: [], patterns: [] },
		(error) => reports.push(error),
	);
	// The control: a good patch of the same file is given.
	const viewer = { id: LOCAL } as const;
	expect(
		await (await host.snapshot(viewer, "rev_1", "snap_1"))?.patch(files.changed),
	).toBeDefined();
	expect(
		await (await opened.snapshot(viewer, reviewId, later.snapshotId))?.patch(files.changed),
	).toBeUndefined();
	const app = new Hono().route("/api/v1", reviewRoutes(opened));
	const answer = await app.request(
		`/api/v1/snapshots/${later.snapshotId}/files/${files.changed}/patch?review=${reviewId}`,
	);
	const text = await answer.text();
	expect(text).not.toContain("/home/me");
	expect(answer.status).toBe(404);
	expect(JSON.parse(text)).toMatchObject({ code: "unavailable", reason: "missing" });
	expect(reports).toEqual([]);
});

test("tells of each saved event once it's in the log, and of nothing else", async () => {
	const review = await madeUpReview();
	const store = await temporaryStore();
	await save(store, review, review.manifest);
	const { reviewId, title, manifest } = review;
	const counts: Array<Promise<number>> = [];
	const count = async () => (await store.pending.list()).actions.length;
	const host = localHost(
		store,
		noRepository,
		{ reviewId, title, manifest, behaviorChanges: [], evidence: [], patterns: [] },
		() => {},
		() => void counts.push(count()),
	);
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const send = async (operationId: string, snapshotId = manifest.snapshotId) => {
		const { status } = await app.request(`/api/v1/reviews/${reviewId}/events`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				operationId,
				snapshotId,
				action: { kind: "decide", decision: "comment", body: "Fine." },
			}),
		});
		return status;
	};
	expect([await send("op_1"), await send("op_2", "snap_other"), await send("op_1")]).toEqual([
		201, 409, 200,
	]);
	expect(await Promise.all(counts)).toEqual([1]);
	await send("op_3");
	expect(await Promise.all(counts)).toEqual([1, 2]);
});

test("back: C21 events are answered in the order that counts, with the highest sequence as the cursor", async () => {
	const review = await madeUpReview();
	const { host, store, reviewId } = await setup(review);
	const { manifest } = review;
	const scope = { reviewId, reviewerId: LOCAL, comparisonId: manifest.comparison.id };
	const decide = (operationId: string, sequence: number) => ({
		operationId,
		sequence,
		snapshotId: manifest.snapshotId,
		action: { kind: "decide" as const, decision: "comment" as const, body: operationId },
		actorId: LOCAL,
		reviewId,
		comparisonId: manifest.comparison.id,
		at: "2026-01-05T10:00:00Z",
	});
	const read = (after: number, ...events: Array<ReturnType<typeof decide>>) =>
		store.reviews.takeIn(
			scope,
			{ serviceReviewId: "hosted_1", after, events, cursor: events.at(-1)?.sequence ?? 0 },
			{ files: manifest.files, patterns: [] },
		);
	const { sequence: _sequence, ...own } = decide("op_here", 0);
	await store.reviews.transaction(reviewId, (held) => held.append(own));
	await read(0, decide("op_there", 1), decide("op_here", 2));

	const viewer = { id: LOCAL } as const;
	const answer = await host.events(viewer, reviewId, 0);
	expect(answer?.events.map(({ operationId }) => operationId)).toEqual(["op_there", "op_here"]);
	expect(answer?.cursor).toBe(2);
	expect((await host.events(viewer, reviewId, 2))?.events).toEqual([]);

	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const shown = await (await app.request(`/api/v1/reviews/${reviewId}`)).json();
	expect(shown).toMatchObject({ cursor: 2, decision: { body: "op_here" } });
});
