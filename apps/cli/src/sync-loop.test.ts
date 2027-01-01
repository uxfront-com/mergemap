import type { SnapshotManifest } from "@mergemap/contracts";
import { temporaryFolder } from "@mergemap/git/test-support";
import { openStore } from "@mergemap/sqlite";
import { pinPullRequest } from "@mergemap/sync";
import {
	act,
	answer,
	commentOn,
	connectTo,
	decide,
	exampleManifest,
	LOCAL_REVIEW,
	locationIn,
	markOn,
	pull,
	standIn,
} from "@mergemap/sync/test-support";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { sharedLine } from "./share-words";
import { syncLoop } from "./sync-loop";

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
	vi.useRealTimers();
});

const SECOND = 1000;

/** A loop on the example review, with everything it says. */
async function loopOn({
	manifest,
	isPinned = true,
	isKnown = true,
}: { manifest?: SnapshotManifest; isPinned?: boolean; isKnown?: boolean } = {}) {
	const hosted = await standIn();
	const example = manifest ?? (await exampleManifest());
	const store = await openStore(locationIn(temporaryFolder()));
	const service = connectTo(hosted);
	const pin = () => pinPullRequest(service, pull);
	const lines: Array<string> = [];
	const problems: Array<unknown> = [];
	const pinned = isPinned ? await pin() : undefined;
	hosted.requests.length = 0;
	const loop = syncLoop({
		service,
		pinned,
		pin,
		isKnown,
		localPolicy: "full-analysis",
		accountId: "user_1",
		review: { reviewId: LOCAL_REVIEW, manifest: example, behaviorChanges: [], evidence: [] },
		pending: store.pending,
		events: () => store.reviews.transaction(LOCAL_REVIEW, async ({ events }) => events),
		say: (line) => void lines.push(line),
		report: (error) => void problems.push(error),
		announce: async () => void lines.push("ANNOUNCED"),
	});
	return {
		hosted,
		store,
		loop,
		lines,
		problems,
		manifest: example,
		act: (
			...actions: Parameters<typeof act> extends [unknown, unknown, ...infer Rest] ? Rest : never
		) => act(store, example, ...actions),
	};
}

/** Waits for something the loop does by itself. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 5 });

test("C11: nothing says shared before the service has acknowledged the snapshot", async () => {
	const { hosted, loop, lines } = await loopOn();
	let open: (() => void) | undefined;
	const gate = new Promise<void>((resolve) => {
		open = resolve;
	});
	let isHeld = false;
	hosted.after = async ({ path }, response) => {
		if (path.endsWith("/complete")) {
			isHeld = true;
			await gate;
		}
		return response;
	};
	loop.start();
	await until(() => expect(isHeld).toBe(true));
	expect(lines).toEqual(["ANNOUNCED"]);
	expect((await loop.state()).items).toEqual([
		{ kind: "snapshot", id: "snap_local", state: "pending" },
	]);
	open?.();
	await until(() => expect(lines).toEqual(["ANNOUNCED", sharedLine]));
	expect((await loop.state()).items).toMatchObject([{ kind: "snapshot", state: "synced" }]);
});

test("C11: a restricted, a failed and a pending item are named, each with its reason", async () => {
	const { hosted, loop, lines, manifest, act: work } = await loopOn();
	await work(
		commentOn(manifest, "Use password = hunter2hunter2 here."),
		commentOn(manifest, "REFUSED", "comment_2"),
		decide("LATER"),
	);
	hosted.before = ({ path, body }) =>
		!path.endsWith("/events")
			? undefined
			: body.includes("REFUSED")
				? answer(400)
				: body.includes("LATER")
					? answer(503)
					: undefined;
	loop.start();
	await until(() => expect(lines).toHaveLength(3));
	expect(lines.slice(1)).toEqual([
		sharedLine,
		[
			"1 action stays on this machine: the text looks like it holds a password.",
			"1 action couldn't be sent: the service refused it. Update Mergemap, and run it again.",
			"1 action waits: the service can't take it right now. Mergemap keeps trying.",
			"To share a comment that was held back, remove it in the review and write it again without that text. If it holds no secret, use other words.",
		].join("\n"),
	]);
	expect((await loop.state()).items.map(({ state, reason }) => [state, reason])).toEqual([
		["synced", undefined],
		["restricted", "holds-a-password"],
		["failed", "refused"],
		["pending", undefined],
	]);
	await loop.stop();
	expect(lines.at(-1)).toBe("1 action waits on this machine for the next run.");
});

test("how to share a held back text is said once, and not of a comment that was removed", async () => {
	const { loop, lines, manifest, act: work } = await loopOn();
	await work(
		commentOn(manifest, "password: hunter2"),
		commentOn(manifest, "secret: hunter2hunter2", "comment_2"),
	);
	loop.start();
	await until(() => expect(lines).toHaveLength(3));
	expect(lines[2]?.split("To share a comment that was held back")).toHaveLength(2);
	expect(lines.join()).not.toContain("hunter2");

	await work(
		{ kind: "remove-comment", commentId: "comment_1" },
		{ kind: "remove-comment", commentId: "comment_2" },
	);
	loop.changed();
	await until(() => expect(lines).toHaveLength(4));
	expect(lines[3]).toBe(
		"4 actions stay on this machine: you removed the comment before it was sent.",
	);
});

const stays = (count: string) =>
	`${count} on this machine: the text looks like it holds a password.`;
const updateIt =
	"To share a decision that was held back, update it without that text. If it holds no secret, use other words.";

test("replaced decision: one that is still held back says to update it, and no word on comments", async () => {
	const { loop, lines, act: work } = await loopOn();
	await work(decide("password: hunter2"));
	loop.start();
	await until(() => expect(lines).toHaveLength(3));
	expect(lines[2]).toBe([stays("1 action stays"), updateIt].join("\n"));
});

test("replaced decision: one that was corrected says nothing of an update, once it's sent or not", async () => {
	const { hosted, loop, lines, act: work } = await loopOn();
	await work(decide("password: hunter2"));
	loop.start();
	await until(() => expect(lines).toHaveLength(3));

	await work(decide("The password is in the vault."));
	loop.changed();
	await until(() => expect(lines).toHaveLength(4));
	expect(lines[3]).toBe(stays("1 action stays"));
	expect(await hosted.events()).toHaveLength(1);

	// Corrected with another secret, the last one is what there is to update.
	await work(decide("password: hunter3"));
	loop.changed();
	await until(() => expect(lines).toHaveLength(5));
	expect(lines[4]).toBe([stays("2 actions stay"), updateIt].join("\n"));
});

test("replaced decision: a comment that is held back beside one keeps its own advice", async () => {
	const { loop, lines, manifest, act: work } = await loopOn();
	await work(
		commentOn(manifest, "password: hunter2"),
		decide("password: hunter2"),
		decide("Fine now."),
	);
	loop.start();
	await until(() => expect(lines).toHaveLength(3));
	expect(lines[2]).toContain("To share a comment that was held back");
	expect(lines[2]).not.toContain("decision");
});

test("C11: a snapshot that the service refuses is never called shared, and isn't tried again", async () => {
	const { hosted, loop, lines, act: work, manifest } = await loopOn();
	await work(markOn(manifest));
	hosted.before = () => answer(404);
	loop.start();
	await until(() => expect(lines).toHaveLength(2));
	expect(lines[1]).toBe(
		"The review couldn't be sent: your account can't reach the review on the service.\n1 action waits: the review itself has to be shared first.",
	);
	const sent = hosted.requests.length;
	loop.changed();
	await vi.advanceTimersByTimeAsync(3600 * SECOND);
	expect(hosted.requests).toHaveLength(sent);
	expect(lines).not.toContain(sharedLine);
});

test("C14: a newer snapshot says to run mergemap again, and to update if it repeats", async () => {
	const { hosted, loop, lines, manifest, act: work } = await loopOn();
	loop.start();
	await until(() => expect(lines).toContain(sharedLine));
	hosted.move({ ...manifest, snapshotId: "snap_other" });
	await work(markOn(manifest));
	loop.changed();
	await until(() => expect(lines).toHaveLength(3));
	expect(lines[2]).toBe(
		"1 action couldn't be sent: the pull request has moved on, or a newer Mergemap shared it. Run `mergemap` again, and update Mergemap if this repeats.",
	);
	const sent = hosted.requests.length;
	await vi.advanceTimersByTimeAsync(3600 * SECOND);
	expect(hosted.requests).toHaveLength(sent);
});

test("a sync that fails on the way is tried after ever longer waits, and said once", async () => {
	const { hosted, loop, lines, act: work, manifest } = await loopOn();
	hosted.before = () => answer(503);
	loop.start();
	await until(() => expect(lines).toHaveLength(2));
	expect(lines[1]).toContain("Mergemap keeps trying");
	let tries = hosted.requests.length;
	for (const seconds of [30, 60, 120, 240, 300, 300]) {
		await vi.advanceTimersByTimeAsync((seconds - 1) * SECOND);
		expect(hosted.requests).toHaveLength(tries);
		await vi.advanceTimersByTimeAsync(SECOND);
		await until(() => expect(hosted.requests.length).toBeGreaterThan(tries));
		await until(() => expect(vi.getTimerCount()).toBe(1));
		tries = hosted.requests.length;
	}
	expect(lines).toHaveLength(2);

	// Work done meanwhile waits for the next try, and goes with it.
	await work(markOn(manifest));
	loop.changed();
	expect(hosted.requests).toHaveLength(tries);
	hosted.before = () => undefined;
	await vi.advanceTimersByTimeAsync(300 * SECOND);
	await until(() => expect(lines).toHaveLength(4));
	expect(lines.slice(2)).toEqual([
		sharedLine,
		"Everything that can be sent is on the service now.",
	]);
	expect(await hosted.events()).toHaveLength(1);
	expect(vi.getTimerCount()).toBe(0);
});

test("the service's own time to wait wins", async () => {
	const { hosted, loop, lines } = await loopOn();
	hosted.before = () => answer(429, { "retry-after": "7" });
	loop.start();
	await until(() => expect(vi.getTimerCount()).toBe(1));
	hosted.before = () => undefined;
	await vi.advanceTimersByTimeAsync(6 * SECOND);
	expect(lines).not.toContain(sharedLine);
	await vi.advanceTimersByTimeAsync(SECOND);
	await until(() => expect(lines).toContain(sharedLine));
});

test("each thing submitted goes at once, and many at a time never overlap", async () => {
	const { hosted, loop, lines, act: work, manifest, problems } = await loopOn();
	let under = 0;
	let most = 0;
	hosted.after = async (_request, response) => {
		under += 1;
		most = Math.max(most, under);
		await new Promise(setImmediate);
		under -= 1;
		return response;
	};
	loop.start();
	for (let index = 0; index < 20; index += 1) {
		await work(commentOn(manifest, `Comment ${index}`, `comment_${index}`));
		loop.changed();
	}
	await until(async () => expect(await hosted.events()).toHaveLength(20));
	await vi.waitFor(async () => expect(await hosted.events()).toHaveLength(20));
	expect([most, problems, lines.filter((line) => line === sharedLine)]).toEqual([
		1,
		[],
		[sharedLine],
	]);
	expect(hosted.to(/complete$/)).toHaveLength(1);
});

test("an ended sign-in stops the sending, and says what to run", async () => {
	const { hosted, loop, lines } = await loopOn();
	hosted.before = () => answer(401);
	loop.start();
	await until(() => expect(lines).toHaveLength(2));
	expect(lines[1]).toContain("has ended. Run `mergemap` again to renew it.");
	expect(await loop.state()).toMatchObject({ signInNeeded: true, items: [{ state: "pending" }] });
	expect(vi.getTimerCount()).toBe(0);
	await loop.stop();
	expect(lines.at(-1)).toContain("The next run shares it.");
});

test("without a pinned pull request it pins first, and announces before it sends", async () => {
	const { hosted, loop, lines } = await loopOn({ isPinned: false });
	hosted.before = () => answer(503);
	loop.start();
	await until(() => expect(vi.getTimerCount()).toBe(1));
	expect(lines.join()).not.toContain("ANNOUNCED");
	hosted.before = () => undefined;
	await vi.advanceTimersByTimeAsync(30 * SECOND);
	await until(() => expect(lines).toContain(sharedLine));
	expect(lines.filter((line) => line === "ANNOUNCED")).toHaveLength(1);
	expect(lines.indexOf("ANNOUNCED")).toBeLessThan(lines.indexOf(sharedLine));
});

test("nothing is promised of a pull request that was never pinned on these commits", async () => {
	const { hosted, loop, lines, act: work } = await loopOn({ isPinned: false, isKnown: false });
	hosted.before = () => answer(503);
	await work(decide("Looks right."));
	loop.start();
	await until(() => expect(vi.getTimerCount()).toBe(1));
	await loop.stop();
	expect(lines.slice(-2)).toEqual([
		"The review itself wasn't shared yet. The next run shares it if the pull request has the same base and head.",
		"1 action waits on this machine. The next run sends it if the pull request has the same base and head.",
	]);
});

test("a pin settles what the end says of later work, whatever was known before", async () => {
	const example = await exampleManifest();
	const elsewhere = {
		...example,
		comparison: { ...example.comparison, base: "e".repeat(40) },
	};
	const moved = await loopOn({ manifest: elsewhere, isPinned: false });
	moved.loop.start();
	await until(() =>
		expect(moved.lines.join()).toContain("the pull request is on other commits now"),
	);
	await moved.act(decide("Too late."), decide("And again."));
	await moved.loop.stop();
	expect(moved.lines.at(-1)).toBe(
		"2 actions wait on this machine. The next run sends them if the pull request has the same base and head.",
	);

	const same = await loopOn({ isPinned: false, isKnown: false });
	same.hosted.before = ({ path }) => (path.endsWith("/events") ? answer(503) : undefined);
	await same.act(decide("Looks right."));
	same.loop.start();
	await until(() => expect(same.lines).toContain(sharedLine));
	await same.loop.stop();
	expect(same.lines.at(-1)).toBe("1 action waits on this machine for the next run.");
});

test("an error nobody expected is reported, and tried again", async () => {
	const { hosted, store, loop, problems, lines } = await loopOn();
	const list = vi
		.spyOn(store.pending, "list")
		.mockRejectedValueOnce(new Error("The disk is full."));
	loop.start();
	await until(() => expect(problems).toEqual([new Error("The disk is full.")]));
	list.mockRestore();
	await vi.advanceTimersByTimeAsync(30 * SECOND);
	await until(() => expect(lines).toContain(sharedLine));
	expect(hosted.to(/complete$/)).toHaveLength(1);
});

test("the end waits a moment for the request under way, and no longer", async () => {
	const { hosted, loop, lines } = await loopOn();
	hosted.after = () => new Promise<Response>(() => {});
	loop.start();
	await until(() => expect(hosted.requests).toHaveLength(1));
	const from = performance.now();
	await loop.stop();
	expect(performance.now() - from).toBeLessThan(4000);
	expect(lines.at(-1)).toContain("wasn't shared yet");
	loop.changed();
	expect(hosted.requests).toHaveLength(1);
});
