import { rmSync } from "node:fs";
import { join } from "node:path";

import { reviewRoutes, UnreadableComparisonError } from "@mergemap/api";
import { IncompatibleSchemaVersionError } from "@mergemap/contracts";
import type {
	AnalyzerMessage,
	ReviewAction,
	ReviewEvent,
	SnapshotManifest,
} from "@mergemap/contracts";
import { GitError, openRepository } from "@mergemap/git";
import type { GitRepository } from "@mergemap/git";
import { createRepository, lines, temporaryFolder, useHome } from "@mergemap/git/test-support";
import { openDraft } from "@mergemap/snapshot";
import { openStore, StoreError } from "@mergemap/sqlite";
import type { LocalStore } from "@mergemap/sqlite";
import { Hono } from "hono";
import { expect, onTestFinished, test } from "vitest";

import { reviewComparisons } from "./comparisons";
import type { ShownComparison } from "./comparisons";
import { localHost } from "./local-host";

const reviewId = "rev_1";

const analysis: Array<AnalyzerMessage> = [
	{ type: "complete", requestId: "req_1", analyzers: [{ id: "analyzer", version: "1.0.0" }] },
];

/** A review in a real repository and a real store, which each run opens at its own two commits. */
async function reviewIn(folder: string) {
	const repository = await openRepository(folder);
	const store = await openStore({
		directory: temporaryFolder(),
		accountId: "local",
		workspaceId: "local",
	});
	onTestFinished(() => store.close());
	const reported: Array<unknown> = [];
	const report = (error: unknown) => void reported.push(error);

	/** What a run does: it saves its snapshot, makes it the review's and opens it. */
	async function run(
		base: string,
		head: string,
		sources: Partial<GitRepository> = {},
		saved: Partial<LocalStore> = {},
	) {
		const revisions = { targetTip: base, base, head, method: "explicit" } as const;
		const draft = await openDraft(repository, { repositoryId: "repo_1", revisions });
		const made = await draft.finish(analysis, store.snapshots);
		const { manifest, behaviorChanges, evidence } = made;
		await store.reviews.setSnapshotId(reviewId, manifest.snapshotId, manifest.comparison);
		const from = { ...repository, ...sources };
		const opened = { reviewId, title: "", manifest, behaviorChanges, evidence, patterns: [] };
		const patch = (fileId: string) => store.snapshots.patch(manifest.snapshotId, fileId);
		const { open, latest, snapshot } = reviewComparisons(
			{ store: { ...store, ...saved }, repository: from, report },
			{ reviewId, own: { manifest, behaviorChanges, evidence, patterns: [], patch } },
		);
		const host = localHost(store, from, opened, report);
		return { manifest, id: manifest.comparison.id, open, latest, snapshot, host };
	}
	return { store, reported, run };
}

/** A repository with three heads of one base, and the review of them. */
async function pushedTwice() {
	useHome();
	const made = createRepository();
	const base = made.commit({ "a.ts": "1\n", "b.ts": "1\n" });
	const first = made.commit({ "a.ts": "2\n", "b.ts": "2\n" }, base);
	const second = made.commit({ "a.ts": "3\n", "b.ts": "1\n" }, first);
	const third = made.commit({ "a.ts": "4\n", "b.ts": "1\n" }, second);
	return { made, base, first, second, third, ...(await reviewIn(made.folder)) };
}

/** The files of a manifest as `git diff --name-status` prints them, without a rename's score. */
const nameStatusOf = ({ files }: SnapshotManifest): Array<string> =>
	files
		.map(({ status, oldPath, newPath }) => {
			const paths = status === "renamed" ? [oldPath, newPath] : [newPath ?? oldPath];
			const letter = { added: "A", removed: "D", renamed: "R", modified: "M" }[status];
			return [letter, ...paths].join("\t");
		})
		.sort();

test("C2 the files since a comparison are the ones Git lists between the two heads", async () => {
	useHome();
	const made = createRepository();
	const shared = { "kept.ts": "kept\n", "target.ts": "target\n" };
	const base = made.commit({ ...shared, "edited.ts": "1\n" });
	const first = made.commit(
		{
			...shared,
			"edited.ts": "2\n",
			"removed.ts": "only in the first head\n",
			"old/name.ts": lines("moved", 10),
			"image.bin": { content: Buffer.from([1, 0, 2]) },
		},
		base,
	);
	// The target moves on, and the change is made again on it.
	const movedBase = made.commit({ ...shared, "target.ts": "moved\n", "edited.ts": "1\n" }, base);
	const second = made.commit(
		{
			...shared,
			"target.ts": "moved\n",
			"edited.ts": "3\n",
			"added.ts": "only in the second head\n",
			"new/name.ts": lines("moved", 10),
			"image.bin": { content: Buffer.from([1, 0, 3]) },
		},
		movedBase,
	);
	const { run } = await reviewIn(made.folder);
	const before = await run(base, first);
	const { open } = await run(movedBase, second);

	const shown = await open({ since: before.id });

	const printed = made.git("diff", "--name-status", "-M", first, second);
	const listed = printed.trim().split("\n");
	expect(listed.map((line) => line.replace(/^R\d+/, "R")).sort()).toEqual(
		nameStatusOf(shown?.manifest as SnapshotManifest),
	);
	expect(listed).toHaveLength(6);
	expect(shown?.manifest.comparison).toMatchObject({ base: first, head: second });
	const fileOf = (path: string) =>
		shown?.manifest.files.find(({ newPath }) => newPath === path) ?? expect.fail(path);
	const patch = JSON.parse((await shown?.patch(fileOf("edited.ts").fileId)) ?? "null");
	expect(patch.content.hunks[0].lines.map(({ text }: { text: string }) => text.trim())).toEqual([
		"2",
		"3",
	]);
	expect(fileOf("image.bin").patch).toBe("binary");
	expect(await shown?.patch(fileOf("image.bin").fileId)).toBeUndefined();
});

test("C5 moving between comparisons changes no saved work, and a file put back has no link", async () => {
	const { base, first, second, store, run } = await pushedTwice();
	const before = await run(base, first);
	const [a, b] = before.manifest.files;
	if (!a || !b?.newBlob) {
		expect.fail("The first comparison changes two files.");
	}
	const anchor = {
		comparisonId: before.id,
		fileId: b.fileId,
		blob: b.newBlob,
		state: "current" as const,
		target: { kind: "file" as const },
	};
	const app = new Hono().route("/", reviewRoutes(before.host));
	const actions: Array<ReviewAction> = [
		{ kind: "mark-file", fileId: a.fileId, contextDigest: a.patchDigest },
		{ kind: "add-comment", commentId: "comment_1", anchor, body: "Why?" },
		{ kind: "decide", decision: "approve", body: "" },
	];
	for (const [index, action] of actions.entries()) {
		const { snapshotId } = before.manifest;
		const response = await app.request(`/reviews/${reviewId}/events`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ operationId: `op_${index}`, snapshotId, action }),
		});
		expect(response.status).toBe(201);
	}
	const scope = { reviewId, reviewerId: "local", comparisonId: before.id };
	await store.drafts.keep(scope, { anchor, body: "Not sent yet" });
	const saved = async () => ({
		held: await store.reviews.transaction(reviewId, async ({ events, marks }) => ({
			events,
			marks: await marks.transaction(scope, (own) => own.list()),
		})),
		drafts: await store.drafts.list(scope),
		pending: await store.pending.list(),
	});
	const { host } = await run(base, second);
	const work = await saved();
	expect(work.held.marks).toHaveLength(1);

	const viewer = { id: "local" } as const;
	const earlier = await host.review(viewer, reviewId, { comparisonId: before.id });
	const since = await host.review(viewer, reviewId, { since: before.id });
	const latest = await host.review(viewer, reviewId);

	expect(await saved()).toEqual(work);
	expect(earlier).toMatchObject({ marks: work.held.marks, history: { reviewedId: before.id } });
	expect(latest?.marks).toEqual([]);
	// The second head has `b.ts` as it was, so only `a.ts` is in the latest comparison.
	const [same] = latest?.manifest.files ?? [];
	expect(earlier?.history?.inLatest).toEqual({ [a.fileId]: same?.fileId });
	expect(since?.manifest.files).toHaveLength(2);
	expect(Object.values(since?.history?.inLatest ?? {})).toEqual([same?.fileId]);
});

test("the changes since a comparison are made once, and again after a failure", async () => {
	const { made, base, first, second, run } = await pushedTwice();
	const real = await openRepository(made.folder);
	const before = await run(base, first);
	const late = new GitError("timed-out", "Git took too long.");
	const answers = [late, undefined];
	let calls = 0;
	const { open } = await run(base, second, {
		async changes(comparison) {
			calls += 1;
			const failure = answers.shift();
			if (failure !== undefined) {
				throw failure;
			}
			return real.changes(comparison);
		},
	});

	await expect(open({ since: before.id })).rejects.toBe(late);
	const [one, other] = await Promise.all([open({ since: before.id }), open({ since: before.id })]);

	expect(calls).toBe(2);
	expect(one?.manifest).toBe(other?.manifest);
});

test("the changes since a comparison with the same head are none", async () => {
	const { base, first, second, run } = await pushedTwice();
	const before = await run(base, second);
	const { open } = await run(first, second);

	const shown = await open({ since: before.id });

	expect(shown?.manifest.files).toEqual([]);
	expect(shown?.history([], "local").inLatest).toEqual({});
});

test("C2 the changes since a comparison need only Git, once the saved snapshots are cleared", async () => {
	const { base, first, second, third, store, run } = await pushedTwice();
	const ids = [await run(base, first), await run(base, second)].map(({ id }) => id);
	const asked = [{ since: ids[0] }, { comparisonId: ids[1], since: ids[0] }];
	const kept = await run(base, third);
	const listed = await Promise.all(asked.map(kept.open));
	await store.snapshots.clear();

	const { open } = await run(base, third);
	const again = await Promise.all(asked.map(open));

	expect(again.map((shown) => shown?.manifest)).toEqual(listed.map((shown) => shown?.manifest));
	expect(again.map((shown) => shown?.manifest.comparison)).toMatchObject([
		{ base: first, head: third },
		{ base: first, head: second },
	]);
	expect(again[0]?.history([], "local").comparisons).toMatchObject([
		{ kind: "unreadable", head: first },
		{ kind: "unreadable", head: second },
		{ kind: "readable", head: third },
	]);
	await expect(open({ comparisonId: ids[0] })).rejects.toThrow(UnreadableComparisonError);
});

test("a comparison whose commits Git no longer has still opens, and nothing since it does", async () => {
	const { made, base, first, second, reported, run } = await pushedTwice();
	const before = await run(base, first);
	const { open } = await run(base, second);
	rmSync(join(made.folder, ".git", "objects", first.slice(0, 2), first.slice(2)));

	expect((await open({ comparisonId: before.id }))?.manifest).toEqual(before.manifest);
	await expect(open({ since: before.id })).rejects.toThrow(UnreadableComparisonError);
	expect(reported).toMatchObject([{ name: "GitError" }]);
});

const decidedOn = (comparisonId: string, sequence: number): ReviewEvent => ({
	sequence,
	operationId: `op_${sequence}`,
	snapshotId: "snap",
	action: { kind: "decide", decision: "approve", body: "" },
	actorId: "local",
	reviewId,
	comparisonId,
	at: "2026-01-05T10:00:00Z",
});

/** The IDs of the comparisons that an opened one says the review had. */
const idsIn = (shown: ShownComparison | undefined) =>
	shown?.history([], "local").comparisons.map(({ comparisonId }) => comparisonId);

test("follow: C24 a run has the review's comparison as the latest once another run moved the review on", async () => {
	const { base, first, second, third, run } = await pushedTwice();
	const before = await run(base, first);
	const own = await run(base, second);
	expect(idsIn(await own.open())).toEqual([before.id, own.id]);
	const next = await run(base, third);

	const shown = await own.open();
	const history = shown?.history([decidedOn(before.id, 1), decidedOn(next.id, 2)], "local");

	expect(await own.latest()).toMatchObject({
		comparison: { manifest: next.manifest },
		isCurrent: true,
	});
	expect(shown?.manifest).toEqual(next.manifest);
	expect(idsIn(shown)).toEqual([before.id, own.id, next.id]);
	expect(history?.reviewedId).toBe(next.id);
	expect(history?.inLatest).toBeUndefined();
	const earlier = await own.open({ comparisonId: own.id });
	expect(earlier?.manifest).toEqual(own.manifest);
	expect(earlier?.history([], "local").inLatest).toBeDefined();
	expect((await own.open({ since: own.id }))?.manifest.comparison).toMatchObject({
		base: second,
		head: third,
	});
});

test("follow: C24 a run that the review comes back to has its own as the latest again, after the other", async () => {
	const { base, first, second, run } = await pushedTwice();
	const own = await run(base, first);
	const next = await run(base, second);
	expect(idsIn(await own.open())).toEqual([own.id, next.id]);

	await run(base, first);

	expect((await own.open())?.manifest).toEqual(own.manifest);
	expect(idsIn(await own.open())).toEqual([next.id, own.id]);
	expect(idsIn(await next.open())).toEqual([next.id, own.id]);
});

test("follow: C25 a run that can't read the later comparison keeps its own, and reports it once", async () => {
	const { base, first, second, third, store, reported, run } = await pushedTwice();
	const answers: Array<() => Promise<undefined>> = [
		async () => undefined,
		async () => {
			throw new IncompatibleSchemaVersionError("99.0.0");
		},
		async () => {
			throw new StoreError("invalid-record", "It can't be used.");
		},
		async () => {
			throw new StoreError("invalid-record", "It can't be used.");
		},
	];
	const before = await run(base, first);
	let later: string | undefined;
	const snapshots = {
		...store.snapshots,
		manifest: async (snapshotId: string) =>
			snapshotId === later ? answers[0]?.() : store.snapshots.manifest(snapshotId),
	};
	const own = await run(base, second, {}, { snapshots });
	const next = await run(base, third);
	later = next.manifest.snapshotId;
	const history = (await own.open())?.history(
		[decidedOn(own.id, 1), decidedOn(next.id, 2)],
		"local",
	);
	// A page can't lead to a comparison that isn't in the list.
	expect(history?.reviewedId).toBe(own.id);

	while (answers.length > 0) {
		expect(await own.latest()).toMatchObject({
			comparison: { manifest: own.manifest },
			isCurrent: false,
		});
		expect(idsIn(await own.open())).toEqual([before.id, own.id]);
		answers.shift();
	}
	expect(reported).toHaveLength(1);

	// It goes on once that one can be read.
	later = undefined;
	expect((await own.latest()).isCurrent).toBe(true);
});

test("follow: a store that fails isn't taken for a comparison that can't be read", async () => {
	const { base, first, second, store, run } = await pushedTwice();
	const failure = new Error("The disk is gone.");
	const snapshots = {
		...store.snapshots,
		manifest: async () => {
			throw failure;
		},
	};
	const own = await run(base, first, {}, { snapshots });
	await run(base, second);

	await expect(own.latest()).rejects.toBe(failure);
});

test("a comparison saved by another major version is listed, and opening it names the version", async () => {
	const { base, first, second, store, run } = await pushedTwice();
	const before = await run(base, first);
	const error = new IncompatibleSchemaVersionError("99.0.0");
	const snapshots = {
		...store.snapshots,
		async manifest(snapshotId: string) {
			if (snapshotId === before.manifest.snapshotId) {
				throw error;
			}
			return store.snapshots.manifest(snapshotId);
		},
	};
	const after = await run(base, second, {}, { snapshots });
	const { open } = after;

	expect((await open())?.history([], "local").comparisons).toMatchObject([
		{ kind: "unreadable", comparisonId: before.id, base, head: first },
		{ kind: "readable", comparisonId: after.id },
	]);
	await expect(open({ comparisonId: before.id })).rejects.toBe(error);
	expect((await open({ since: before.id }))?.manifest.comparison).toMatchObject({
		base: first,
		head: second,
	});
});

test("a comparison from an older log says what its snapshot still knows, and is never left out", async () => {
	const { base, first, second, store, run } = await pushedTwice();
	const before = await run(base, first);
	const reviews = {
		...store.reviews,
		comparisons: async () => [
			{ snapshotId: "snap_gone" },
			{ snapshotId: "snap_half", comparison: { id: "cmp_half" } },
			{ snapshotId: before.manifest.snapshotId },
		],
	};
	const after = await run(base, second, {}, { reviews });
	const { open } = after;

	expect((await open())?.history([], "local").comparisons).toEqual([
		{ kind: "unreadable" },
		{ kind: "unreadable", comparisonId: "cmp_half" },
		{ kind: "readable", comparisonId: before.id, base, head: first },
		{ kind: "readable", comparisonId: after.id, base, head: second },
	]);
	for (const asked of [{ comparisonId: "cmp_half" }, { since: "cmp_half" }]) {
		await expect(open(asked)).rejects.toThrow(UnreadableComparisonError);
	}
});

test("a comparison that an older log names twice is listed once, where it came last", async () => {
	const { base, first, second, store, run } = await pushedTwice();
	const before = await run(base, first);
	const rows: Array<{ snapshotId: string }> = [];
	const reviews = { ...store.reviews, comparisons: async () => rows };
	const after = await run(base, second, {}, { reviews });
	for (const { manifest } of [after, before, before, after]) {
		rows.push({ snapshotId: manifest.snapshotId });
	}

	const shown = await after.open();

	const ids = shown?.history([], "local").comparisons.map(({ comparisonId }) => comparisonId);
	expect(ids).toEqual([before.id, after.id]);
});

test("the changes since a comparison claim no finding, and no description that changed", async () => {
	useHome();
	const made = createRepository();
	const jobs = { id: "jobs", name: "Jobs", paths: ["src"] };
	const systems = [{ id: "core", name: "Core", subsystems: [jobs] }];
	const treeWith = (text: string, files: Record<string, string> = { "src/old.ts": "1\n" }) => ({
		"codespace.json": JSON.stringify({ version: 1, systems }),
		".mergemap/behavior/jobs.md": `---\nscope: subsystem\nowner: jobs\n---\n\n## Runs\n\n${text}\n`,
		...files,
	});
	const base = made.commit(treeWith("It [runs](/src/old.ts)."));
	const first = made.commit(treeWith("It [runs](/src/old.ts) once."), base);
	const second = made.commit(treeWith("It [runs](/src/old.ts) twice.", {}), first);
	const { run } = await reviewIn(made.folder);
	const before = await run(base, first);
	const { manifest, open } = await run(base, second);
	expect(manifest.evidenceIds).toHaveLength(1);

	const shown = await open({ since: before.id });

	expect(shown?.manifest.files).toHaveLength(2);
	expect(shown?.manifest.evidenceIds).toEqual([]);
	expect(shown).toMatchObject({ evidence: [], behaviorChanges: [], patterns: [] });
});

test("carry: C13 a run's own comparison is readable among the earlier ones, with its snapshot gone", async () => {
	const { base, first, second, store, reported, run } = await pushedTwice();
	const gone = new Set<string>();
	const snapshots = {
		...store.snapshots,
		manifest: async (snapshotId: string) =>
			gone.has(snapshotId) ? undefined : store.snapshots.manifest(snapshotId),
	};
	const own = await run(base, first, {}, { snapshots });
	gone.add(own.manifest.snapshotId);
	const next = await run(base, second);

	const shown = await own.open();

	expect(shown?.manifest).toEqual(next.manifest);
	expect(shown?.history([], "local").comparisons).toEqual([
		{ kind: "readable", comparisonId: own.id, base, head: first },
		{ kind: "readable", comparisonId: next.id, base, head: second },
	]);
	expect((await own.open({ comparisonId: own.id }))?.manifest).toBe(own.manifest);
	expect(reported).toEqual([]);
});
