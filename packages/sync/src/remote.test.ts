import type { SnapshotManifest } from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import { clone, createRepository, useHome, write } from "@mergemap/git/test-support";
import type { TestRepository } from "@mergemap/git/test-support";
import { draftOf, finished } from "@mergemap/snapshot/test-support";
import { beforeEach, expect, test } from "vitest";

import { pinPullRequest, SyncServiceError } from "./service";
import { temporaryStore } from "./store-support";
import { syncReview } from "./sync";
import {
	act,
	commentOn,
	connectTo,
	decide,
	examplePull,
	LOCAL_REVIEW,
	markOn,
	pull,
	standIn,
	summaryOf,
	syncTo,
} from "./test-support";
import type { StandIn } from "./test-support";

beforeEach(() => {
	useHome();
});

function commitAll(repository: TestRepository, text: string): string {
	write(repository.folder, "src/a.ts", text);
	repository.git("add", "--all");
	repository.git("commit", "--quiet", "-m", "change");
	return repository.git("rev-parse", "HEAD");
}

/** A checkout on a pushed branch of a remote, and the service that reads the branch from there. */
async function pushedBranch() {
	const remote = createRepository();
	const base = commitAll(remote, "export const a = 1;\n");
	const checkout = clone(remote);
	checkout.git("checkout", "--quiet", "-b", "feature");
	const head = commitAll(checkout, "export const a = 2;\n");
	checkout.git("push", "--quiet", "origin", "feature");
	let isReachable = true;
	const hosted = await standIn({
		readPull: () =>
			isReachable
				? {
						repositoryId: "repo_1",
						targetTip: remote.git("rev-parse", "main"),
						base: remote.git("merge-base", "main", "feature"),
						head: remote.git("rev-parse", "feature"),
					}
				: undefined,
	});
	return {
		remote,
		checkout,
		base,
		head,
		hosted,
		store: await temporaryStore(),
		disconnect: () => {
			isReachable = false;
		},
	};
}

/** The snapshot of two commits, as the command makes it. */
const analyze = async (checkout: TestRepository, base: string, head: string) =>
	finished(await draftOf(checkout, base, head));

/** What the service got apart from being asked to pin. */
const sentTo = (hosted: StandIn) =>
	hosted.requests.filter(({ path }) => !path.endsWith("/comparisons"));

const restricted = ({ snapshotId }: SnapshotManifest) => [
	`${snapshotId} restricted not-on-pull-request`,
	"op_1 restricted not-on-pull-request",
];

test("C5 nothing is sent for a head that isn't pushed", async () => {
	const { checkout, base, hosted, store } = await pushedBranch();
	const manifest = await analyze(checkout, base, commitAll(checkout, "export const a = 3;\n"));
	await act(store, manifest, decide("Looks right."));

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual(restricted(manifest));
	expect(sentTo(hosted)).toEqual([]);
});

test("C5 nothing is sent for a head that only another remote has", async () => {
	const { remote, checkout, base, hosted, store } = await pushedBranch();
	const other = clone(remote, "--bare");
	checkout.git("remote", "add", "other", other.folder);
	const head = commitAll(checkout, "export const a = 3;\n");
	checkout.git("push", "--quiet", "other", "feature");
	// Git's own record can't tell the two remotes apart here.
	expect(await (await openRepository(checkout.folder)).isPushed(head)).toBe(true);
	const manifest = await analyze(checkout, base, head);
	await act(store, manifest, decide("Looks right."));

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual(restricted(manifest));
	expect(sentTo(hosted)).toEqual([]);
});

test("C5 nothing is sent when the remote-tracking branch is out of date", async () => {
	const { remote, checkout, base, head, hosted, store } = await pushedBranch();
	const colleague = clone(remote);
	colleague.git("checkout", "--quiet", "feature");
	colleague.git("reset", "--quiet", "--hard", base);
	commitAll(colleague, "export const a = 4;\n");
	colleague.git("push", "--quiet", "--force", "origin", "feature");
	expect(checkout.git("rev-parse", "origin/feature")).toBe(head);
	const manifest = await analyze(checkout, base, head);
	await act(store, manifest, decide("Looks right."));

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual(restricted(manifest));
	expect(sentTo(hosted)).toEqual([]);
});

test("C5 everything waits while the remote can't be reached", async () => {
	const { checkout, base, head, hosted, store, disconnect } = await pushedBranch();
	const manifest = await analyze(checkout, base, head);
	await act(store, manifest, decide("Looks right."));
	disconnect();
	const service = connectTo(hosted);

	const refused = await pinPullRequest(service, pull).catch((error: unknown) => error);
	const { items } = await syncReview({
		service,
		pinned: undefined,
		localPolicy: "full-analysis",
		accountId: "user_1",
		review: { reviewId: LOCAL_REVIEW, manifest, behaviorChanges: [], evidence: [], patterns: [] },
		pending: store.pending,
	});

	expect(refused).toBeInstanceOf(SyncServiceError);
	expect(summaryOf(items)).toEqual([`${manifest.snapshotId} pending`, "op_1 pending"]);
	expect(sentTo(hosted)).toEqual([]);
	expect((await store.pending.list()).actions).toHaveLength(1);
});

/** The branch a pin gives when the service answers this for it. */
const targetNamed = async (targetBranch: unknown) => {
	const hosted = await standIn({ readPull: () => ({ ...examplePull, targetBranch }) });
	return (await pinPullRequest(connectTo(hosted), pull)).targetBranch;
};

test("the branch that a pull request merges into is read as text from outside", async () => {
	expect(await targetNamed("release/2.x")).toBe("release/2.x");
	expect(await targetNamed("вітка/日本")).toBe("вітка/日本");
	expect(await targetNamed("\u001b[2Jma\r\nin\u202e\u200b\u0000")).toBe("[2Jmain");
	expect(await targetNamed("x".repeat(255))).toBe("x".repeat(255));
	for (const unusable of [
		undefined,
		null,
		"",
		7,
		["main"],
		{ name: "main" },
		"\u001b\u0007",
		"main  (checked)",
		"main\u2028Base",
		"x".repeat(256),
	]) {
		expect(await targetNamed(unusable)).toBeUndefined();
	}
});

test("C6 only the events of the pushed comparison are sent", async () => {
	const { checkout, base, head, hosted, store } = await pushedBranch();
	const pushed = await analyze(checkout, base, head);
	const unpushed = await analyze(checkout, base, commitAll(checkout, "export const a = 3;\n"));
	await act(store, pushed, commentOn(pushed, "On pushed work."), decide("Pushed."));
	await act(store, unpushed, commentOn(unpushed, "On my own work.", "comment_2"), markOn(unpushed));

	const { items } = await syncTo(hosted, store, pushed);

	expect(summaryOf(items)).toEqual([
		`${pushed.snapshotId} synced`,
		"op_1 synced",
		"op_2 synced",
		"op_3 restricted not-on-pull-request",
		"op_4 restricted not-on-pull-request",
	]);
	expect((await hosted.events()).map(({ operationId }) => operationId)).toEqual(["op_1", "op_2"]);
	expect(hosted.bodies()).not.toContain("On my own work.");
	expect(hosted.bodies()).not.toContain(unpushed.comparison.head);
});

test("C6 an uncommitted edit never changes what is sent", async () => {
	const { checkout, base, head } = await pushedBranch();
	const target = checkout.git("rev-parse", "origin/main");
	const sendFrom = async () => {
		const store = await temporaryStore();
		const hosted = await standIn({
			readPull: () => ({ repositoryId: "repo_1", targetTip: target, base, head }),
		});
		const manifest = await analyze(checkout, base, head);
		await act(store, manifest, commentOn(manifest, "Why 2?"), markOn(manifest));
		const { items } = await syncTo(hosted, store, manifest);
		expect(items.map(({ state }) => state)).toEqual(Array(3).fill("synced"));
		return hosted.requests.map(({ path, body }) => [path, body]);
	};
	const before = await sendFrom();

	write(checkout.folder, "src/a.ts", "export const a = 'edited';\n");
	write(checkout.folder, "src/staged.ts", "export const staged = 1;\n");
	checkout.git("add", "src/staged.ts");
	write(checkout.folder, "src/new.ts", "export const unknown = 1;\n");
	expect(checkout.git("status", "--porcelain").split("\n")).toHaveLength(3);

	expect(await sendFrom()).toEqual(before);
});
