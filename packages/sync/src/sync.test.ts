import { globSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import type { Fetch } from "@mergemap/api/client";
import type { SnapshotManifest } from "@mergemap/contracts";
import { temporaryFolder } from "@mergemap/git/test-support";
import { markFile } from "@mergemap/review";
import { expect, test, vi } from "vitest";

import { PROJECTION_VERSION } from "./project";
import {
	bindRepository,
	connectSync,
	createProject,
	listProjects,
	pinPullRequest,
	SyncServiceError,
} from "./service";
import { temporaryStore } from "./store-support";
import { previewSync } from "./sync";
import type { Item } from "./sync";
import {
	act,
	answer,
	behaviorOn,
	commentOn,
	connectTo,
	credentials,
	decide,
	exampleManifest,
	examplePull,
	LOCAL_REVIEW,
	markOn,
	ORIGIN,
	pull,
	standIn,
	summaryOf,
	syncTo,
} from "./test-support";
import type { StandIn } from "./test-support";

const remove = (commentId = "comment_1") => ({ kind: "remove-comment", commentId }) as const;
const restore = (commentId = "comment_1") => ({ kind: "restore-comment", commentId }) as const;

/** A stand-in, a store and the example, with nothing done on it yet. */
async function setUp(options: Parameters<typeof standIn>[0] = {}) {
	const directory = temporaryFolder();
	const store = await temporaryStore(directory);
	return { directory, store, hosted: await standIn(options), manifest: await exampleManifest() };
}

const isEvent = ({ method, path }: { method: string; path: string }) =>
	method === "POST" && path.endsWith("/events");

const operationsIn = async (hosted: StandIn) =>
	(await hosted.events()).map(({ operationId }) => operationId);

/** Everything an error says, with its causes. */
function wordsOf(error: unknown): string {
	return error instanceof Error
		? [error.message, error.stack, JSON.stringify(error), wordsOf(error.cause)].join("\n")
		: String(error);
}

const DRAFT = "an unsent draft";

test.each<[string, (hosted: StandIn) => void]>([
	["a success", () => {}],
	["a 401", (hosted) => (hosted.before = (it) => (isEvent(it) ? answer(401) : undefined))],
	["a 500", (hosted) => (hosted.before = (it) => (isEvent(it) ? answer(500) : undefined))],
	[
		"a dropped connection",
		(hosted) =>
			(hosted.after = async (it, response) => {
				if (isEvent(it)) {
					throw new TypeError("fetch failed", { cause: new Error("read ECONNRESET") });
				}
				return response;
			}),
	],
])("C7 no draft and no credential shows after %s", async (_, disturb) => {
	const { hosted, store, manifest } = await setUp();
	const comment = commentOn(manifest, "Is this rounded twice?");
	await act(store, manifest, comment, markOn(manifest), decide("Looks right."));
	if (comment.kind === "add-comment") {
		await store.drafts.keep(
			{ reviewId: LOCAL_REVIEW, reviewerId: "local", comparisonId: manifest.comparison.id },
			{ anchor: comment.anchor, body: DRAFT },
		);
	}
	disturb(hosted);
	const written: Array<string> = [];
	const write = (chunk: string | Uint8Array) => {
		written.push(String(chunk));
		return true;
	};
	const spies = [
		vi.spyOn(process.stdout, "write").mockImplementation(write),
		vi.spyOn(process.stderr, "write").mockImplementation(write),
		...(["log", "info", "warn", "error", "debug"] as const).map((name) =>
			vi.spyOn(console, name).mockImplementation((...words) => void write(words.join(" "))),
		),
	];

	const result = await syncTo(hosted, store, manifest);
	const thrown: Array<unknown> = [];
	await connectTo(hosted)
		.reviews.events("nothing", 0)
		.catch((error: unknown) => thrown.push(error));
	for (const spy of spies) {
		spy.mockRestore();
	}

	expect(await store.drafts.count()).toBe(1);
	expect(thrown).toHaveLength(1);
	const said = [JSON.stringify(result), ...written, ...thrown.map(wordsOf)].join("\n");
	for (const { path, body, headers } of hosted.requests) {
		const { authorization, ...others } = headers;
		expect(authorization).toBe(`Bearer ${credentials.user_1}`);
		expect(others).not.toHaveProperty("cookie");
		expect(JSON.stringify([path, body, others])).not.toContain(credentials.user_1);
		expect(JSON.stringify([path, body, others])).not.toContain(DRAFT);
	}
	expect(said).not.toContain(credentials.user_1);
	expect(said).not.toContain(DRAFT);
	expect(said).not.toContain("SERVER WORDS");
	expect(written).toEqual([]);
});

test("C7 a credential that no header takes is never quoted", () => {
	const credential = "line one\nline two";
	expect(() => connectSync({ origin: ORIGIN, credential })).toThrow(/^The credential holds/);
	try {
		connectSync({ origin: ORIGIN, credential });
	} catch (error) {
		expect(wordsOf(error)).not.toContain("line one");
	}
});

test("C7 a request refuses redirects, sends no cookie and has a time limit", async () => {
	const calls: Array<RequestInit | undefined> = [];
	const fetch: Fetch = async (_url, init) => {
		calls.push(init);
		return answer(500);
	};
	const service = connectSync({ origin: ORIGIN, credential: "credential", fetch });
	await expect(pinPullRequest(service, pull)).rejects.toThrow("The service answered 500.");
	await expect(service.reviews.events("rev", 0)).rejects.toThrow("The service answered 500.");
	expect(calls).toHaveLength(2);
	for (const call of calls) {
		expect(call).toMatchObject({ redirect: "error", credentials: "omit" });
		expect(call?.signal).toBeInstanceOf(AbortSignal);
	}
});

test("only the request that carries the manifest may take a minute", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("Looks right."));
	const timeout = vi.spyOn(AbortSignal, "timeout");

	await syncTo(hosted, store, manifest);
	const limits = timeout.mock.calls.map(([limit]) => limit);
	timeout.mockRestore();

	expect(hosted.requests.map(({ path }, index) => [path.split("/").at(-1), limits[index]])).toEqual(
		[
			["comparisons", 10_000],
			["runs", 10_000],
			["complete", 60_000],
			["events", 10_000],
		],
	);
});

test.each(["metadata-only", "structured-evidence", "selective-source", "full-analysis"])(
	"C8 under %s nothing is dropped in silence",
	async (policy) => {
		const { hosted, store, manifest } = await setUp({ policy });
		await act(
			store,
			manifest,
			commentOn(manifest, "Is this rounded twice?", "kept"),
			commentOn(manifest, "password: hunter2", "secret"),
			remove("secret"),
			restore("secret"),
			commentOn(manifest, "Never mind.", "removed"),
			remove("removed"),
			commentOn(manifest, "Gone.", "gone", "file_that_is_gone"),
			remove("elsewhere"),
			decide(""),
		);

		const { items } = await syncTo(hosted, store, manifest);

		expect(summaryOf(items)).toEqual([
			"snap_local synced",
			"op_1 synced",
			"op_2 restricted holds-a-password",
			"op_3 restricted comment-not-synced",
			"op_4 restricted comment-not-synced",
			"op_5 restricted removed-before-sync",
			"op_6 restricted removed-before-sync",
			"op_7 failed file-not-in-snapshot",
			"op_8 failed refused",
			"op_9 synced",
		]);
		const [sent] = hosted.manifests();
		expect(sent?.files).toHaveLength(manifest.files.length);
		expect(sent?.unchangedFiles).toHaveLength(manifest.unchangedFiles.length);
		expect(items[0]?.withheld).toEqual(replacedIn(manifest, sent));
		if (policy === "metadata-only") {
			expect(items[0]?.withheld).toHaveLength(21);
		}
	},
);

/** What a reader of the sent manifest can't see, found by comparing the two. */
function replacedIn(local: SnapshotManifest, sent: SnapshotManifest | undefined) {
	const found: NonNullable<Item["withheld"]> = [];
	const compare = (field: string, id: string, before: unknown, after: unknown) => {
		if (JSON.stringify(before) !== JSON.stringify(after)) {
			found.push({ field, id, reason: "policy" });
		}
	};
	for (const [index, system] of local.systems.entries()) {
		const id = `withheld-system-${index + 1}`;
		compare("system.id", id, system.id, sent?.systems[index]?.id);
		compare("system.name", id, system.name, sent?.systems[index]?.name);
	}
	for (const [index, subsystem] of local.subsystems.entries()) {
		const id = `withheld-subsystem-${index + 1}`;
		compare("subsystem.id", id, subsystem.id, sent?.subsystems[index]?.id);
		compare("subsystem.name", id, subsystem.name, sent?.subsystems[index]?.name);
	}
	for (const [index, file] of local.files.entries()) {
		compare("file.oldPath", file.fileId, file.oldPath, sent?.files[index]?.oldPath);
		compare("file.newPath", file.fileId, file.newPath, sent?.files[index]?.newPath);
	}
	for (const [index, file] of local.unchangedFiles.entries()) {
		compare("unchangedFile.path", file.fileId, file.path, sent?.unchangedFiles[index]?.path);
	}
	for (const [index, { target, anchors }] of local.edges.entries()) {
		const other = sent?.edges[index];
		if (target.kind === "unresolved") {
			compare("edge.target.reference", `edge_${index + 1}`, target, other?.target);
		}
		compare("edge.anchors", `edge_${index + 1}`, anchors.length, other?.anchors.length);
	}
	let roots = 0;
	for (const [index, { scope, capabilities }] of local.coverage.entries()) {
		const other = sent?.coverage[index];
		const id = scope.kind === "file" ? scope.fileId : `withheld/root-${(roots += 1)}`;
		if (scope.kind === "root") {
			compare("coverage.scope.path", id, scope, other?.scope);
		}
		for (const name of ["semantics", "framework"] as const) {
			compare(`coverage.${name}.reason`, id, capabilities[name], other?.capabilities[name]);
		}
	}
	compare("ownership.problem", "base", local.ownership?.base, sent?.ownership?.base);
	compare("evidenceIds", "snapshot", local.evidenceIds, sent?.evidenceIds);
	return found;
}

test("C8 an entry with only marks and one that can't be read each have an item", async () => {
	const { directory, hosted, store, manifest } = await setUp();
	const [file] = manifest.files;
	const by = { reviewId: LOCAL_REVIEW, reviewerId: "local", actorId: "local" };
	const at = "2026-01-05T10:00:00Z";
	const contextDigest = `sha256:${"5".repeat(64)}`;
	if (file !== undefined) {
		await markFile(
			{ ...by, operationId: "op_marks", at, contextDigest },
			file,
			manifest.comparison.id,
			store.marks,
		);
	}
	await act(store, manifest, decide("Looks right."), decide("Second thoughts."));
	const [path = ""] = globSync("*/log.sqlite", { cwd: directory });
	const database = new DatabaseSync(join(directory, path));
	database.exec("UPDATE events SET record = '{}' WHERE operation_id = 'op_1'");
	database.close();

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual([
		"snap_local synced",
		"op_marks failed marks-only",
		"op_2 synced",
		"unreadable-1 failed unreadable",
	]);
	expect((await operationsIn(hosted)).join()).toBe("op_2");
});

test("C8 marks that name no review have an item, and marks on another review have none", async () => {
	const { hosted, store, manifest } = await setUp();
	const [file] = manifest.files;
	if (file === undefined) {
		throw new Error("The example has no file.");
	}
	await markFile(
		{
			reviewId: "rev_other",
			reviewerId: "local",
			actorId: "local",
			operationId: "op_other",
			at: "2026-01-05T10:00:00Z",
			contextDigest: `sha256:${"5".repeat(64)}`,
		},
		file,
		manifest.comparison.id,
		store.marks,
	);
	const [other] = (await store.pending.list()).actions;
	if (other?.kind !== "marks") {
		throw new Error("The mark isn't in the log.");
	}
	const pending = {
		...store.pending,
		list: async () => ({
			actions: [other, { ...other, operationId: "op_empty", marks: [] }],
			unreadable: [],
		}),
	};

	const { items } = await syncTo(hosted, { pending }, manifest);

	expect(summaryOf(items)).toEqual(["snap_local synced", "op_empty failed marks-only"]);
});

test("C8 another review's actions are neither sent nor listed", async () => {
	const { hosted, store, manifest } = await setUp();
	await store.reviews.transaction("rev_other", (held) =>
		held.append({
			operationId: "op_other",
			snapshotId: manifest.snapshotId,
			action: decide("On another review."),
			actorId: "local",
			reviewId: "rev_other",
			comparisonId: manifest.comparison.id,
			at: "2026-01-05T10:00:00Z",
		}),
	);

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual(["snap_local synced"]);
	expect(await operationsIn(hosted)).toEqual([]);
	expect((await store.pending.list()).actions).toHaveLength(1);
});

test("C10 each state is reached, and synced only once the service has answered", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(
		store,
		manifest,
		decide("Looks right."),
		commentOn(manifest, "password: hunter2"),
		commentOn(manifest, "Gone.", "gone", "file_that_is_gone"),
		decide("Held up."),
	);
	const seen: Array<string> = [];
	const held: Array<string> = [];
	hosted.after = async (request, response) => {
		if (/complete$|events$/.test(request.path)) {
			// The service has saved it here, and the caller doesn't know yet.
			held.push(`${request.path.split("/").at(-1)} after ${seen.length}`);
			await sleep(20);
			expect(seen.filter((it) => it.includes("synced"))).toHaveLength(held.length - 1);
		}
		return response;
	};
	const { events } = await store.reviews.transaction(LOCAL_REVIEW, async (it) => it);
	hosted.before = ({ body }) =>
		body.includes(events[3]?.operationId ?? "?") ? answer(503) : undefined;

	const { items } = await syncTo(hosted, store, manifest, {
		onChange: (item) => seen.push(...summaryOf([item])),
	});

	expect(held).toHaveLength(2);
	expect(summaryOf(items)).toEqual([
		"snap_local synced",
		"op_1 synced",
		"op_2 restricted holds-a-password",
		"op_3 failed file-not-in-snapshot",
		"op_4 pending",
	]);
	expect(seen).toEqual([
		"snap_local pending",
		"op_1 pending",
		"op_2 pending",
		"op_3 pending",
		"op_4 pending",
		"snap_local pending",
		"snap_local synced",
		"op_1 synced",
		"op_2 restricted holds-a-password",
		"op_3 failed file-not-in-snapshot",
	]);
});

test("C10 a reported item stays as it was, and names nothing withheld when nothing is", async () => {
	const { hosted, store, manifest } = await setUp({ policy: "full-analysis" });
	const { ownership: _ownership, ...rest } = manifest;
	const reported: Array<Item> = [];

	await syncTo(
		hosted,
		store,
		{ ...rest, coverage: [] },
		{ onChange: (item) => reported.push(item) },
	);

	expect(reported).toEqual([
		{ kind: "snapshot", id: "snap_local", state: "pending" },
		{ kind: "snapshot", id: "snap_local", state: "synced" },
	]);
});

/** Every row of both files of a store. */
function rowsIn(directory: string) {
	return globSync("*/*.sqlite", { cwd: directory })
		.sort()
		.map((path) => {
			const database = new DatabaseSync(join(directory, path), { readOnly: true });
			const tables = database
				.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
				.all();
			const rows = tables.map(({ name }) => [
				name,
				database.prepare(`SELECT * FROM "${String(name)}"`).all(),
			]);
			database.close();
			return rows;
		});
}

test.each([
	["the start", /\/runs$/, []],
	["the completion", /\/complete$/, []],
	["an event", /\/events$/, ["snap_local"]],
])("C11 a 401 at %s asks for a new sign-in and changes nothing", async (_, path, synced) => {
	const { directory, hosted, store, manifest } = await setUp();
	await store.snapshots.save(manifest, []);
	const comment = commentOn(manifest, "Is this rounded twice?");
	await act(store, manifest, comment, markOn(manifest));
	if (comment.kind === "add-comment") {
		await store.drafts.keep(
			{ reviewId: LOCAL_REVIEW, reviewerId: "local", comparisonId: manifest.comparison.id },
			{ anchor: comment.anchor, body: DRAFT },
		);
	}
	const before = rowsIn(directory);
	expect(JSON.stringify(before)).toContain(DRAFT);
	hosted.before = (request) => (path.test(request.path) ? answer(401) : undefined);

	const { items, signInNeeded } = await syncTo(hosted, store, manifest);

	expect(signInNeeded).toBe(true);
	expect(items.map(({ id, state }) => [id, state])).toEqual(
		["snap_local", "op_1", "op_2"].map((id) => [id, synced.includes(id) ? "synced" : "pending"]),
	);
	expect(rowsIn(directory)).toEqual(before);
	// It stops there.
	expect(hosted.requests.filter((it) => it.method === "POST" && path.test(it.path))).toHaveLength(
		1,
	);
});

test.each<[string, () => Response, { retryAfter?: number }]>([
	["a 429 with a wait", () => answer(429, { "retry-after": "30" }), { retryAfter: 30 }],
	["a 429 with a date", () => answer(429, { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" }), {}],
	["a 429 with part of a second", () => answer(429, { "retry-after": "1.5" }), {}],
	["a 429 with no wait", () => answer(429, { "retry-after": "0" }), {}],
	["a 429 with a wait of years", () => answer(429, { "retry-after": "99999999" }), {}],
	["a 503", () => answer(503), {}],
	["a page in place of an answer", () => new Response("<html>Sign in to the Wi-Fi</html>"), {}],
	["an answer that is null", () => new Response("null"), {}],
	["an answer with no event", () => Response.json({ marks: [] }), {}],
])("after %s the rest waits, and nothing is acknowledged", async (_, respond, more) => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("One."), decide("Two."));
	hosted.before = (request) => (isEvent(request) ? respond() : undefined);

	const result = await syncTo(hosted, store, manifest);

	expect(result).toEqual({
		items: expect.anything(),
		signInNeeded: false,
		sent: expect.anything(),
		...more,
	});
	expect(summaryOf(result.items)).toEqual(["snap_local synced", "op_1 pending", "op_2 pending"]);
	expect(hosted.requests.filter(isEvent)).toHaveLength(1);
	expect((await store.pending.list()).actions).toHaveLength(2);
});

test.each<[number, Array<string>]>([
	[403, ["snap_local synced", "op_1 failed no-access", "op_2 pending"]],
	[404, ["snap_local synced", "op_1 failed no-access", "op_2 pending"]],
	[413, ["snap_local synced", "op_1 failed refused", "op_2 synced"]],
])("a %i on an event fails it", async (status, expected) => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("One."), decide("Two."));
	hosted.before = (request) =>
		isEvent(request) && request.body.includes("op_1") ? answer(status) : undefined;

	expect(summaryOf((await syncTo(hosted, store, manifest)).items)).toEqual(expected);
});

test.each<[number, string]>([
	[400, "refused"],
	[404, "no-access"],
	[409, "conflict"],
])("a %i on the snapshot fails it, and no event is sent", async (status, reason) => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("One."));
	hosted.before = ({ path }) => (path.endsWith("/complete") ? answer(status) : undefined);

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual([`snap_local failed ${reason}`, "op_1 pending"]);
	expect(hosted.requests.filter(isEvent)).toEqual([]);
	expect(hosted.to(/complete$/)).toHaveLength(status === 409 ? 2 : 1);
});

test("a completion that names another snapshot isn't a receipt", async () => {
	const { hosted, store, manifest } = await setUp();
	hosted.before = ({ path }) =>
		path.endsWith("/complete") ? Response.json({ snapshotId: "snap_other" }) : undefined;

	expect(summaryOf((await syncTo(hosted, store, manifest)).items)).toEqual(["snap_local pending"]);
});

test("an event that a newer snapshot shuts out fails as such, and stays", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("One."), decide("Two."));
	hosted.after = async (request, response) => {
		const [sent] = hosted.manifests();
		if (request.path.endsWith("/complete") && sent !== undefined) {
			hosted.move({ ...sent, snapshotId: "snap_newer" });
		}
		return response;
	};

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual([
		"snap_local synced",
		"op_1 failed newer-snapshot",
		"op_2 failed newer-snapshot",
	]);
	expect((await store.pending.list()).actions).toHaveLength(2);
	expect(hosted.requests.filter((it) => it.method === "GET")).toHaveLength(1);
});

test("an event that got through before the snapshot moved is acknowledged, for its own account", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("One."), decide("Two."));
	// The first send of `op_1` lands, and its answer is lost.
	hosted.after = async (request, response) => {
		if (isEvent(request)) {
			throw new TypeError("fetch failed");
		}
		return response;
	};
	await syncTo(hosted, store, manifest);
	expect(await operationsIn(hosted)).toEqual(["op_1"]);
	// Somebody else's operation has the ID of the second one.
	const [sent] = hosted.manifests();
	if (sent === undefined) {
		throw new Error("No snapshot arrived.");
	}
	hosted.after = async (_request, response) => response;
	await connectTo(hosted, "user_2").reviews.send("hosted_1", {
		operationId: "op_2",
		snapshotId: sent.snapshotId,
		action: decide("Theirs."),
	});
	// Somebody pinned a later head and shared it.
	hosted.move({
		...sent,
		snapshotId: "snap_newer",
		comparison: { ...sent.comparison, id: "cmp_newer", head: "e".repeat(40) },
	});

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual([
		"snap_local synced",
		"op_1 synced",
		"op_2 failed newer-snapshot",
	]);
	expect((await store.pending.list()).actions.map((it) => it.operationId)).toEqual(["op_2"]);
});

test("a comment removed before its first sync stays, and is sent once it's restored", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, commentOn(manifest, "Never mind."), remove());

	expect(summaryOf((await syncTo(hosted, store, manifest)).items)).toEqual([
		"snap_local synced",
		"op_1 restricted removed-before-sync",
		"op_2 restricted removed-before-sync",
	]);
	expect(hosted.bodies()).not.toContain("Never mind.");

	await act(store, manifest, restore());
	expect(summaryOf((await syncTo(hosted, store, manifest)).items)).toEqual([
		"snap_local synced",
		"op_1 synced",
		"op_2 synced",
		"op_3 synced",
	]);
	expect((await store.pending.list()).actions).toEqual([]);
});

test("a removed comment that an earlier send got through is acknowledged, and its removal sent", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, commentOn(manifest, "Never mind."));
	hosted.after = async (request, response) => {
		if (isEvent(request)) {
			throw new TypeError("fetch failed");
		}
		return response;
	};
	await syncTo(hosted, store, manifest);
	hosted.after = async (_request, response) => response;
	await act(store, manifest, remove());

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual(["snap_local synced", "op_1 synced", "op_2 synced"]);
	expect(await operationsIn(hosted)).toEqual(["op_1", "op_2"]);
	expect(hosted.requests.filter((it) => isEvent(it) && it.body.includes("op_1"))).toHaveLength(1);
});

test("a refused removal holds back no later action on the comment", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, commentOn(manifest, "Mind this."));
	await syncTo(hosted, store, manifest);
	await act(store, manifest, remove(), restore());
	hosted.before = (request) =>
		isEvent(request) && request.body.includes("op_2") ? answer(413) : undefined;

	expect(summaryOf((await syncTo(hosted, store, manifest)).items)).toEqual([
		"snap_local synced",
		"op_2 failed refused",
		"op_3 synced",
	]);
});

test("a second sync starts the same run and sends no event again, and another policy a new run", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("One."));
	await syncTo(hosted, store, manifest);
	await syncTo(hosted, store, manifest);
	expect(hosted.runs.size).toBe(1);
	expect(hosted.to(/complete$/)).toHaveLength(1);
	expect(hosted.requests.filter(isEvent)).toHaveLength(1);

	await syncTo(hosted, store, manifest, { localPolicy: "metadata-only" });
	expect(hosted.runs.size).toBe(2);
	expect(hosted.manifests()[1]?.files[0]?.newPath).toBe("withheld/file-1");
});

/** The operation of each run that a stand-in was asked to start. */
const startsOn = (hosted: StandIn): Array<unknown> =>
	hosted.to(/\/runs$/).map(({ body }) => JSON.parse(body).operationId);

test("one snapshot on two pinned comparisons is two operations", async () => {
	const { hosted, store, manifest } = await setUp();
	const pinned = await pinPullRequest(connectTo(hosted), pull);
	await syncTo(hosted, store, manifest, { pinned });
	await syncTo(hosted, store, manifest, { pinned: { ...pinned, id: "pinned_again" } });

	expect(startsOn(hosted)).toHaveLength(2);
	expect(new Set(startsOn(hosted)).size).toBe(2);
});

test("a snapshot is sent again once the rules of the projection have changed", async () => {
	const { hosted, store, manifest } = await setUp();
	await syncTo(hosted, store, manifest);
	expect(hosted.to(/complete$/)).toHaveLength(1);

	vi.resetModules();
	vi.doMock("./project", async (original) => ({
		...(await original<object>()),
		PROJECTION_VERSION: PROJECTION_VERSION + 1,
	}));
	const later = await import("./test-support");
	vi.doUnmock("./project");
	await later.syncTo(hosted, store, manifest);

	expect(new Set(startsOn(hosted)).size).toBe(2);
	expect(hosted.to(/complete$/)).toHaveLength(2);
});

test("two syncs at once apply each event once", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("One."), decide("Two."), markOn(manifest));

	const results = await Promise.all([1, 2].map(() => syncTo(hosted, store, manifest)));

	for (const { items } of results) {
		expect(items.map(({ state }) => state)).toEqual(Array(4).fill("synced"));
	}
	expect(await operationsIn(hosted)).toEqual(["op_1", "op_2", "op_3"]);
	expect((await store.pending.list()).actions).toEqual([]);
});

test("an error of the pending log goes to the caller, and the event is still there", async () => {
	const { hosted, store, manifest } = await setUp();
	await act(store, manifest, decide("One."));
	const pending = {
		list: () => store.pending.list(),
		acknowledge: () => Promise.reject(new Error("The disk is full.")),
	};

	await expect(syncTo(hosted, { pending }, manifest)).rejects.toThrow("The disk is full.");
	expect((await store.pending.list()).actions).toHaveLength(1);
});

test.each<[string, Response]>([
	["no comparison", Response.json({ id: "a", reviewId: "b" })],
	["no review", Response.json({ id: "a" })],
	["a list", Response.json([])],
])("a pin with %s is an error, not a pinned comparison", async (_, response) => {
	const hosted = await standIn();
	hosted.before = () => response;
	await expect(pinPullRequest(connectTo(hosted), pull)).rejects.toBeInstanceOf(SyncServiceError);
});

test.each([{ id: "" }, { id: 1 }, { reviewId: "" }, { reviewId: null }])(
	"a pin with %j is an error, not a pinned comparison",
	async (fields) => {
		const hosted = await standIn();
		hosted.after = async (_request, response) =>
			Response.json({ ...(await response.json()), ...fields });
		await expect(pinPullRequest(connectTo(hosted), pull)).rejects.toBeInstanceOf(SyncServiceError);
	},
);

test.each([undefined, null, {}, { data: null }])(
	"a service whose policy is %j shares under the strictest one",
	async (policy) => {
		const { hosted, store, manifest } = await setUp();
		hosted.after = async (request, response) => {
			if (!request.path.endsWith("/comparisons")) {
				return response;
			}
			const { policy: _policy, ...pinned } = await response.json();
			return Response.json({ ...pinned, policy });
		};
		await syncTo(hosted, store, manifest);
		expect(hosted.manifests()[0]?.files[0]?.newPath).toBe("withheld/file-1");
	},
);

const strict = "metadata-only";
const wide = "structured-evidence";

/** Which of the two reports a review shows, by its first file's path. */
async function shownBy(hosted: StandIn): Promise<string> {
	const { manifest, behaviorChanges } = await hosted.shown();
	const isWide = manifest.files[0]?.newPath === "src/orders/refund.ts";
	expect(behaviorChanges).toHaveLength(isWide ? 1 : 0);
	return isWide ? wide : strict;
}

test.each([[[strict, wide, strict]], [[wide, strict, wide]], [[wide, strict, wide, strict, wide]]])(
	"C13: after %j the service shows the last report",
	async (policies) => {
		const { hosted, store, manifest } = await setUp();
		const behaviorChanges = [behaviorOn(manifest)];
		for (const [index, localPolicy] of policies.entries()) {
			const { items } = await syncTo(hosted, store, manifest, { localPolicy, behaviorChanges });
			expect(summaryOf(items)).toEqual(["snap_local synced"]);
			expect(await shownBy(hosted)).toBe(localPolicy);
			expect(hosted.manifests()).toHaveLength(index + 1);
		}
	},
);

test("C13: a crash in the last run, and a repeat, still give it one report", async () => {
	const { hosted, store, manifest } = await setUp();
	const sync = (localPolicy: string) =>
		syncTo(hosted, store, manifest, { localPolicy, behaviorChanges: [behaviorOn(manifest)] });
	await sync(strict);
	await sync(wide);
	// The third run is started, and the process ends before its completion.
	hosted.before = ({ path }) => (path.endsWith("/complete") ? answer(503) : undefined);
	await sync(strict);
	expect(await shownBy(hosted)).toBe(wide);
	const open = hosted.runs.size;

	hosted.before = () => undefined;
	await sync(strict);
	await sync(strict);

	expect(await shownBy(hosted)).toBe(strict);
	expect(hosted.runs.size).toBe(open);
	expect(hosted.manifests()).toHaveLength(3);
});

test("C13: another description alone is another report", async () => {
	const { hosted, store, manifest } = await setUp();
	const texts = ["It is paid once.", "It is paid twice.", "It is paid once."];
	for (const proposedText of texts) {
		await syncTo(hosted, store, manifest, {
			behaviorChanges: [behaviorOn(manifest, { proposedText })],
		});
		expect((await hosted.shown()).behaviorChanges[0]?.proposedText).toBe(proposedText);
	}
	expect(hosted.manifests()).toHaveLength(3);
});

test("C13: a comparison that was pinned later keeps its place", async () => {
	const { hosted, store, manifest } = await setUp();
	await syncTo(hosted, store, manifest);
	const [sent] = hosted.manifests();
	if (sent === undefined) {
		throw new Error("No snapshot arrived.");
	}
	hosted.move({
		...sent,
		snapshotId: "snap_newer",
		comparison: { ...sent.comparison, id: "cmp_2" },
	});

	expect(summaryOf((await syncTo(hosted, store, manifest)).items)).toEqual(["snap_local synced"]);
	expect((await hosted.shown()).manifest.snapshotId).toBe("snap_newer");
});

test("runs that are all completed end in a conflict, and never go on for good", async () => {
	const { hosted, store, manifest } = await setUp();
	await syncTo(hosted, store, manifest);
	hosted.before = ({ path }) =>
		path.endsWith("/runs")
			? Response.json({ runId: "run", status: "completed", lease: null })
			: undefined;

	expect(summaryOf((await syncTo(hosted, store, manifest, { localPolicy: strict })).items)).toEqual(
		["snap_local failed conflict"],
	);
	expect(hosted.to(/runs$/).length).toBeLessThan(200);
});

test.each([{}, { manifest: null }, { manifest: {} }])(
	"a review that answers %j isn't one that shows the snapshot",
	async (document) => {
		const { hosted, store, manifest } = await setUp();
		await syncTo(hosted, store, manifest);
		hosted.before = ({ method, path }) =>
			method === "GET" && path.endsWith("/hosted_1") ? Response.json(document) : undefined;
		expect(summaryOf((await syncTo(hosted, store, manifest)).items)).toEqual([
			"snap_local pending",
		]);
	},
);

test("the next call of a run sends its events alone, unless the review or a policy is another", async () => {
	const { hosted, store, manifest } = await setUp();
	const pinned = await pinPullRequest(connectTo(hosted), pull);
	const { sent } = await syncTo(hosted, store, manifest, { pinned });
	// Somebody else shares the same comparison under another policy meanwhile.
	await syncTo(hosted, store, manifest, { pinned, localPolicy: strict });
	const before = hosted.requests.length;
	await act(store, manifest, decide("Looks right."));

	const next = await syncTo(hosted, store, manifest, { pinned, sent });

	expect(summaryOf(next.items)).toEqual(["snap_local synced", "op_1 synced"]);
	expect(next.sent).toEqual(sent);
	expect(hosted.requests.slice(before).map(({ path }) => path.split("/").at(-1))).toEqual([
		"events",
	]);
	expect(await shownBy(hosted)).toBe(strict);

	const behaviorChanges = [behaviorOn(manifest)];
	const other = await syncTo(hosted, store, manifest, { pinned, sent, behaviorChanges });
	expect(other.sent).not.toEqual(sent);
	expect(await shownBy(hosted)).toBe(wide);
});

test("a review under other local IDs is sent whole, under the pinned ones", async () => {
	const { hosted, store } = await setUp();
	const manifest = await exampleManifest({}, { ...examplePull, repositoryId: "repo_local" });
	await act(
		store,
		manifest,
		markOn(manifest),
		commentOn(manifest, "Is this rounded twice?"),
		decide("Looks right."),
	);

	const { items } = await syncTo(hosted, store, manifest);

	expect(items.map(({ state }) => state)).toEqual(Array(4).fill("synced"));
	expect(hosted.bodies()).not.toContain("repo_local");
	expect(hosted.bodies()).not.toContain(manifest.comparison.id);
});

test("a preview gives what a sync goes by, and asks the service nothing", async () => {
	const { hosted, store, manifest } = await setUp();
	const pinned = await pinPullRequest(connectTo(hosted), pull);
	const review = {
		reviewId: LOCAL_REVIEW,
		manifest,
		behaviorChanges: [behaviorOn(manifest, { proposedText: "return total" })],
	};
	const before = hosted.requests.length;
	for (const localPolicy of [strict, "full-analysis"]) {
		const preview = await previewSync({ pinned, localPolicy, review });
		expect(hosted.requests).toHaveLength(before);
		expect(preview).toMatchObject({ policy: localPolicy === strict ? strict : wide });
		const { items } = await syncTo(await standIn(), store, manifest, {
			localPolicy,
			behaviorChanges: review.behaviorChanges,
		});
		expect("withheld" in preview && preview.withheld).toEqual(items[0]?.withheld);
	}
	const elsewhere = { ...pinned, comparison: { ...pinned.comparison, head: "e".repeat(40) } };
	expect(await previewSync({ pinned: elsewhere, localPolicy: wide, review })).toEqual({
		failed: "not-on-pull-request",
	});
});

test("projects are listed, created and bound", async () => {
	const { hosted } = await setUp();
	const service = connectTo(hosted);
	expect(await listProjects(service, "workspace_1")).toEqual([]);
	const project = await createProject(service, "workspace_1", "Widgets");
	expect(project).toEqual({ id: "project_1", name: "Widgets" });
	expect(await listProjects(service, "workspace_1")).toEqual([project]);
	expect(await bindRepository(service, project.id, "acme/widgets")).toBe(
		"binding_project_1_acme/widgets",
	);
	expect(await bindRepository(service, project.id, "acme/widgets")).toBe(
		"binding_project_1_acme/widgets",
	);
});

test.each([{}, { projects: {} }, { projects: [null] }, { projects: [{ id: "a" }] }])(
	"a list of projects like %j is an error",
	async (document) => {
		const { hosted } = await setUp();
		hosted.before = () => Response.json(document);
		await expect(listProjects(connectTo(hosted), "workspace_1")).rejects.toBeInstanceOf(
			SyncServiceError,
		);
	},
);
