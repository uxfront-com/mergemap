import {
	chmodSync,
	existsSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	truncateSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { IncompatibleSchemaVersionError } from "@mergemap/contracts";
import type { BehaviorChange, Evidence, Pattern, ReviewMark } from "@mergemap/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { PendingAction } from "./log";
import { indexMigrations, logMigrations } from "./migrations";
import { openStore } from "./store";
import type { LocalStore } from "./store";
import {
	addMark,
	filesIn,
	locationIn,
	manifestOf,
	marksIn,
	runChild,
	scope,
	temporaryFolder,
	workspaceFolder,
} from "./test-support";

/** Longer than a child process takes, or two that write to one store. */
const CHILD_TIMEOUT_MS = 30_000;
/** Longer than a slow runner takes to put 150,000 marks. */
const MANY_MARKS_TIMEOUT_MS = 30_000;
const SECRET = "a line of the reviewer's private source";

let directory: string;
let remove: () => void;
let opened: Array<LocalStore>;

beforeEach(() => {
	({ directory, remove } = temporaryFolder());
	opened = [];
});
afterEach(async () => {
	await Promise.all(opened.map((store) => store.close()));
	remove();
});

async function open(ids: { accountId?: string; workspaceId?: string } = {}): Promise<LocalStore> {
	const store = await openStore({ ...locationIn(directory), ...ids });
	opened.push(store);
	return store;
}

const pathOf = (name: string): string => join(workspaceFolder(directory), name);

/** Changes a file through a connection of its own. */
function change(name: string, sql: string): void {
	const database = new DatabaseSync(pathOf(name));
	database.exec(sql);
	database.close();
}

const patches = [
	{ fileId: "file_scheduler", text: `@@ -1 +1 @@\r\n-old\n+${SECRET} \0 é 🙂\n` },
	{ fileId: "file_queue", text: "" },
];
const operationsIn = async (store: LocalStore): Promise<Array<string>> =>
	(await store.pending.list()).actions.map((action) => action.operationId);

/** The marks of an unsent action, which is one of marks. */
const writtenBy = (action: PendingAction | undefined): Array<ReviewMark> =>
	action?.kind === "marks" ? action.marks : [];

const holdsSecret = (): boolean =>
	Object.values(filesIn(workspaceFolder(directory))).some((bytes) => bytes.includes(SECRET));

test("reopens a snapshot", async () => {
	const first = await open();
	await first.snapshots.save(manifestOf("snap_1"), patches);
	await first.snapshots.save(manifestOf("snap_2"), []);
	await first.snapshots.save(manifestOf("snap_other", "cmp_other"), []);
	await first.close();

	const { snapshots, close } = await open();

	expect(await snapshots.manifest("snap_1")).toEqual(manifestOf("snap_1"));
	expect(await snapshots.patch("snap_1", "file_scheduler")).toBe(patches[0]?.text);
	expect(await snapshots.patch("snap_1", "file_queue")).toBe("");
	expect(await snapshots.patch("snap_2", "file_queue")).toBeUndefined();
	expect(await snapshots.manifest("snap_3")).toBeUndefined();
	expect(await snapshots.latest(scope.comparisonId)).toEqual(manifestOf("snap_2"));
	expect(await snapshots.latest("cmp_none")).toBeUndefined();
	await close();
	change("index.sqlite", "DROP TABLE patches");
	expect(await (await open()).snapshots.manifest("snap_1")).toEqual(manifestOf("snap_1"));
});

const behaviorChange = (id: string): BehaviorChange => ({
	id,
	entity: { kind: "subsystem", id: "jobs" },
	sectionId: "retries",
	baseText: null,
	proposedText: `Retries\n\n${SECRET} é 🙂`,
	origin: "authored",
	evidenceIds: [],
	verification: "unverified",
	anchors: [],
});

test("reopens a snapshot's behavior changes in their order, and the last save wins", async () => {
	const first = await open();
	const changes = [behaviorChange("bc_2"), behaviorChange("bc_1")];
	await first.snapshots.save(manifestOf("snap_1"), patches, changes);
	await first.snapshots.save(manifestOf("snap_2"), []);
	await first.close();

	const { snapshots } = await open();
	expect(await snapshots.behaviorChanges("snap_1")).toEqual(changes);
	expect(await snapshots.behaviorChanges("snap_2")).toEqual([]);
	expect(await snapshots.behaviorChanges("snap_3")).toBeUndefined();
	await snapshots.save(manifestOf("snap_1"), [], [behaviorChange("bc_3")]);
	expect(await snapshots.behaviorChanges("snap_1")).toEqual([behaviorChange("bc_3")]);
	await snapshots.clear();
	expect(await snapshots.behaviorChanges("snap_1")).toBeUndefined();
	expect(holdsSecret()).toBe(false);
});

test("a snapshot saved before there were behavior changes has none", async () => {
	await (await open()).close();
	const path = pathOf("index.sqlite");
	rmSync(path);
	const [tables = ""] = indexMigrations;
	const old = new DatabaseSync(path);
	old.exec(tables);
	old.exec("PRAGMA user_version = 1");
	old
		.prepare("INSERT INTO snapshots (snapshot_id, comparison_id, manifest) VALUES (?, ?, ?)")
		.run("snap_1", scope.comparisonId, JSON.stringify(manifestOf("snap_1")));
	old.close();

	const { snapshots } = await open();
	expect(await snapshots.manifest("snap_1")).toEqual(manifestOf("snap_1"));
	expect(await snapshots.behaviorChanges("snap_1")).toEqual([]);
});

test("a behavior change that the contract refuses is neither saved nor read", async () => {
	const { snapshots } = await open();
	const bad = { ...behaviorChange("bc_1"), sectionId: "" };
	await expect(snapshots.save(manifestOf("snap_1"), patches, [bad])).rejects.toMatchObject({
		code: "invalid-record",
	});
	expect(await snapshots.manifest("snap_1")).toBeUndefined();

	await snapshots.save(manifestOf("snap_1"), patches, [behaviorChange("bc_1")]);
	for (const text of [JSON.stringify([bad]), "{"]) {
		change("index.sqlite", `UPDATE snapshots SET behavior = '${text.replaceAll("'", "''")}'`);
		await expect(snapshots.behaviorChanges("snap_1")).rejects.toMatchObject({
			code: "invalid-record",
		});
	}
});

const evidenceOf = (id: string): Evidence => ({
	id,
	kind: "rule",
	revision: "b".repeat(40),
	source: "personal-runner",
	recordedAt: "2026-01-02T03:04:05.000Z",
	summary: `The section cites ${SECRET}.`,
	anchors: [],
});

test("reopens a snapshot's evidence in its order, and the last save wins", async () => {
	const first = await open();
	const evidence = [evidenceOf("ev_2"), evidenceOf("ev_1")];
	await first.snapshots.save(manifestOf("snap_1"), patches, [], evidence);
	await first.snapshots.save(manifestOf("snap_2"), []);
	await first.close();

	const { snapshots } = await open();
	expect(await snapshots.evidence("snap_1")).toEqual(evidence);
	expect(await snapshots.evidence("snap_2")).toEqual([]);
	expect(await snapshots.evidence("snap_3")).toBeUndefined();
	await snapshots.save(manifestOf("snap_1"), [], [], [evidenceOf("ev_3")]);
	expect(await snapshots.evidence("snap_1")).toEqual([evidenceOf("ev_3")]);
	await snapshots.clear();
	expect(await snapshots.evidence("snap_1")).toBeUndefined();
	expect(holdsSecret()).toBe(false);
});

test("a snapshot saved before there was evidence has none, and keeps the rest", async () => {
	const written = await open();
	await written.snapshots.save(manifestOf("snap_1"), patches, [behaviorChange("bc_1")]);
	await written.close();
	const added = indexMigrations.findIndex((sql) => sql.includes("COLUMN evidence"));
	change(
		"index.sqlite",
		`ALTER TABLE snapshots DROP COLUMN groups; ALTER TABLE snapshots DROP COLUMN evidence; PRAGMA user_version = ${added}`,
	);

	const { snapshots } = await open();
	expect(await snapshots.evidence("snap_1")).toEqual([]);
	expect(await snapshots.behaviorChanges("snap_1")).toEqual([behaviorChange("bc_1")]);
	await snapshots.save(manifestOf("snap_1"), [], [], [evidenceOf("ev_1")]);
	expect(await snapshots.evidence("snap_1")).toEqual([evidenceOf("ev_1")]);
});

test("evidence that the contract refuses is neither saved nor read", async () => {
	const { snapshots } = await open();
	const bad = { ...evidenceOf("ev_1"), id: "" };
	await expect(snapshots.save(manifestOf("snap_1"), patches, [], [bad])).rejects.toMatchObject({
		code: "invalid-record",
	});
	expect(await snapshots.manifest("snap_1")).toBeUndefined();

	await snapshots.save(manifestOf("snap_1"), patches, [], [evidenceOf("ev_1")]);
	for (const text of [JSON.stringify([bad]), "{"]) {
		change("index.sqlite", `UPDATE snapshots SET evidence = '${text.replaceAll("'", "''")}'`);
		await expect(snapshots.evidence("snap_1")).rejects.toMatchObject({ code: "invalid-record" });
	}
});

const groupOf = (id: string): Pattern => ({
	id,
	ruleId: "replace-text",
	ruleVersion: "1.0.0",
	comparisonId: scope.comparisonId,
	manifestDigest: `sha256:${"a".repeat(64)}`,
	candidates: ["file_scheduler", "file_queue"],
	matches: [{ fileId: "file_scheduler", occurrences: 2 }],
	exceptions: [{ fileId: "file_queue", reason: "It also changes other lines." }],
	transformation: { kind: "replace-text", from: "old", to: SECRET },
});

test("follow: reopens a snapshot's groups with how their search ended, and clearing removes them", async () => {
	const first = await open();
	const complete = {
		search: "complete" as const,
		patterns: [groupOf("group_2"), groupOf("group_1")],
	};
	const failed = { search: "failed" as const, patterns: [] };
	await first.snapshots.save(manifestOf("snap_1"), patches, [], [], complete);
	await first.snapshots.save(manifestOf("snap_2"), [], [], [], failed);
	await first.snapshots.save(manifestOf("snap_3"), []);
	await first.close();

	const { snapshots } = await open();
	expect(await snapshots.groups("snap_1")).toEqual(complete);
	expect(await snapshots.groups("snap_2")).toEqual(failed);
	expect(await snapshots.groups("snap_3")).toBeUndefined();
	expect(await snapshots.groups("snap_4")).toBeUndefined();
	await snapshots.save(manifestOf("snap_1"), patches, [], [], failed);
	expect(await snapshots.groups("snap_1")).toEqual(failed);
	await snapshots.save(manifestOf("snap_1"), patches, [], [], complete);
	expect(holdsSecret()).toBe(true);
	await snapshots.clear();
	expect(await snapshots.groups("snap_1")).toBeUndefined();
	expect(holdsSecret()).toBe(false);
});

test("follow: a snapshot saved before its groups were doesn't say, and keeps the rest", async () => {
	const written = await open();
	await written.snapshots.save(manifestOf("snap_1"), patches, [], [evidenceOf("ev_1")]);
	await written.close();
	const added = indexMigrations.findIndex((sql) => sql.includes("COLUMN groups"));
	change(
		"index.sqlite",
		`ALTER TABLE snapshots DROP COLUMN groups; PRAGMA user_version = ${added}`,
	);

	const { snapshots } = await open();
	expect(await snapshots.groups("snap_1")).toBeUndefined();
	expect(await snapshots.evidence("snap_1")).toEqual([evidenceOf("ev_1")]);
});

test("follow: a group that the contract refuses is neither saved nor read", async () => {
	const { snapshots } = await open();
	const groups = { search: "complete" as const, patterns: [groupOf("group_1")] };
	const bad = { ...groups, patterns: [{ ...groupOf("group_1"), ruleId: "" }] };
	await expect(snapshots.save(manifestOf("snap_1"), patches, [], [], bad)).rejects.toMatchObject({
		code: "invalid-record",
	});
	expect(await snapshots.manifest("snap_1")).toBeUndefined();

	await snapshots.save(manifestOf("snap_1"), patches, [], [], groups);
	const unknown = { ...groups, search: "halfway" };
	const texts = [bad, unknown, { search: "complete" }, null, []].map((saved) =>
		JSON.stringify(saved),
	);
	for (const text of [...texts, "{"]) {
		change("index.sqlite", `UPDATE snapshots SET groups = '${text.replaceAll("'", "''")}'`);
		await expect(snapshots.groups("snap_1")).rejects.toMatchObject({ code: "invalid-record" });
	}
});

test("reopens a snapshot as it was saved last, and counts it as the latest", async () => {
	const { snapshots } = await open();
	await snapshots.save(manifestOf("snap_1"), patches);
	await snapshots.save(manifestOf("snap_2"), []);

	const again = { ...manifestOf("snap_1"), evidenceIds: ["ev_1"] };
	await snapshots.save(again, [{ fileId: "file_queue", text: "new" }]);

	expect(await snapshots.latest(scope.comparisonId)).toEqual(again);
	expect(await snapshots.patch("snap_1", "file_queue")).toBe("new");
	expect(await snapshots.patch("snap_1", "file_scheduler")).toBeUndefined();
});

test("keeps the previous snapshot when a save throws", async () => {
	const { snapshots } = await open();
	await snapshots.save(manifestOf("snap_1"), patches);
	const failure = new Error("The engine stopped.");
	const interrupted = function* () {
		yield { fileId: "file_scheduler", text: "new" };
		throw failure;
	};

	await expect(snapshots.save(manifestOf("snap_2"), interrupted())).rejects.toBe(failure);
	const again = { ...manifestOf("snap_1"), evidenceIds: ["ev_1"] };
	await expect(snapshots.save(again, interrupted())).rejects.toBe(failure);

	expect(await snapshots.latest(scope.comparisonId)).toEqual(manifestOf("snap_1"));
	expect(await snapshots.manifest("snap_2")).toBeUndefined();
	expect(await snapshots.patch("snap_2", "file_scheduler")).toBeUndefined();
	expect(await snapshots.patch("snap_1", "file_scheduler")).toBe(patches[0]?.text);
});

test(
	"keeps the previous snapshot when a save's process is killed",
	async () => {
		const first = await open();
		await first.snapshots.save(manifestOf("snap_1"), patches);
		await first.close();

		expect(await runChild("dieSaving", directory)).toMatchObject({ signal: "SIGKILL" });

		const { snapshots } = await open();
		expect(await snapshots.latest(scope.comparisonId)).toEqual(manifestOf("snap_1"));
		expect(await snapshots.patch("snap_1", "file_scheduler")).toBe(patches[0]?.text);
		expect(await snapshots.manifest("snap_2")).toBeUndefined();
		expect(await snapshots.patch("snap_2", "file_scheduler")).toBeUndefined();
	},
	CHILD_TIMEOUT_MS,
);

test(
	"survives a kill straight after the write returns",
	async () => {
		expect(await runChild("writeAndDie", directory)).toMatchObject({ signal: "SIGKILL" });

		const store = await open();
		const marks = await marksIn(store.marks);
		expect(marks.map((mark) => mark.fileId)).toEqual(["file_op_1", "file_op_2", "file_op_3"]);
		expect(await store.pending.list()).toEqual({
			actions: marks.map((mark) => ({
				kind: "marks",
				actorId: "user_1",
				operationId: mark.operationId,
				marks: [mark],
			})),
			unreadable: [],
		});
	},
	CHILD_TIMEOUT_MS,
);

test("clears only the index", async () => {
	const store = await open();
	await store.snapshots.save(manifestOf("snap_1"), patches);
	await addMark(store.marks, "op_1");
	const [marks, pending] = [await marksIn(store.marks), await store.pending.list()];
	expect(holdsSecret()).toBe(true);

	await store.snapshots.clear();

	expect(holdsSecret()).toBe(false);
	expect(await store.snapshots.manifest("snap_1")).toBeUndefined();
	expect(await store.snapshots.latest(scope.comparisonId)).toBeUndefined();
	expect(await store.snapshots.patch("snap_1", "file_scheduler")).toBeUndefined();
	expect(await marksIn(store.marks)).toEqual(marks);
	expect(await store.pending.list()).toEqual(pending);
	expect(pending.actions).toHaveLength(1);
});

test("clears only the index, once another connection has finished reading", async () => {
	const store = await open();
	await store.snapshots.save(manifestOf("snap_1"), patches);
	const reader = new DatabaseSync(pathOf("index.sqlite"));
	reader.exec("BEGIN; SELECT count(*) FROM patches;");
	let reading = true;

	const cleared = store.snapshots.clear().then(() => reading);
	await setTimeout(100);
	expect(holdsSecret()).toBe(true);
	reading = false;
	reader.close();

	expect(await cleared).toBe(false);
	expect(holdsSecret()).toBe(false);
});

test.each<[string, (path: string) => void]>([
	["deleted", (path) => rmSync(path)],
	["overwritten with text", (path) => writeFileSync(path, "not a database\n".repeat(1000))],
	["cut short", (path) => truncateSync(path, 10_000)],
	[
		"zeroed in the middle",
		(path) => {
			const bytes = readFileSync(path);
			writeFileSync(path, bytes.fill(0, 8192, bytes.length - 4096));
		},
	],
])("rebuilds a lost index: %s", async (_, damage) => {
	const first = await open();
	await first.snapshots.save(manifestOf("snap_1"), [
		{ fileId: "file_scheduler", text: SECRET.repeat(1000) },
	]);
	await addMark(first.marks, "op_1");
	const pending = await first.pending.list();
	await first.close();
	damage(pathOf("index.sqlite"));

	const store = await open();

	expect(await store.snapshots.manifest("snap_1")).toBeUndefined();
	expect(await store.snapshots.patch("snap_1", "file_scheduler")).toBeUndefined();
	expect(await store.pending.list()).toEqual(pending);
	expect(pending.actions).toHaveLength(1);
	await store.snapshots.save(manifestOf("snap_2"), patches);
	expect(await store.snapshots.latest(scope.comparisonId)).toEqual(manifestOf("snap_2"));
});

test.each<[string, (bytes: Buffer) => Buffer]>([
	["overwritten with text", () => Buffer.from("not a database\n".repeat(1000))],
	["zeroed in the middle", (bytes) => bytes.fill(0, 4096, 12_288)],
])("refuses a damaged log and leaves it as it is: %s", async (_, damage) => {
	const first = await open();
	await addMark(first.marks, "op_1");
	await first.snapshots.save(manifestOf("snap_1"), patches);
	await first.close();
	const path = pathOf("log.sqlite");
	const damaged = damage(readFileSync(path));
	writeFileSync(path, damaged);

	await expect(open()).rejects.toMatchObject({
		code: "unreadable-log",
		message: expect.stringContaining(path),
	});

	expect(readFileSync(path).equals(damaged)).toBe(true);
	expect(existsSync(pathOf("index.sqlite"))).toBe(true);
});

test("logs an operation once", async () => {
	const { marks, pending } = await open();
	const mark = await addMark(marks, "op_1", { file: "a" });
	const other = { ...mark, fileId: "file_b" };
	await marks.transaction(scope, async (given) => {
		await given.put([
			{ ...mark, fileId: "file_c", operationId: "op_2", history: eventsOf("op_2") },
		]);
		await given.put([{ ...other, operationId: "op_2", history: eventsOf("op_2") }]);
	});
	const before = await pending.list();

	await marks.transaction(scope, (given) => given.put([mark]));

	expect(await pending.list()).toEqual(before);
	expect(before.actions.map((action) => writtenBy(action).map(({ fileId }) => fileId))).toEqual([
		["file_a"],
		["file_c", "file_b"],
	]);

	const stored = await marksIn(marks);
	for (const different of [other, { ...mark, contextDigest: mark.patchDigest }]) {
		await expect(marks.transaction(scope, (given) => given.put([different]))).rejects.toMatchObject(
			{ code: "operation-reused" },
		);
	}
	expect(await marksIn(marks)).toEqual(stored);
	expect(await pending.list()).toEqual(before);

	await addMark(marks, "op_1", { actorId: "user_2", file: "d" });
	expect((await pending.list()).actions.map(({ actorId }) => actorId)).toEqual([
		"user_1",
		"user_1",
		"user_2",
	]);
});

/** A history of one event. */
function eventsOf(operationId: string, actorId = scope.reviewerId) {
	return [{ kind: "marked" as const, operationId, actorId, at: "2026-01-05T10:00:00Z" }];
}

test("logs an operation once for each actor that one transaction writes for", async () => {
	const { marks, pending } = await open();
	const mark = await addMark(marks, "op_1");
	await pending.acknowledge({ actorId: "user_1", operationId: "op_1" });

	await marks.transaction(scope, (given) =>
		given.put(
			["user_1", "user_2"].map((actorId) => ({
				...mark,
				fileId: `file_${actorId}`,
				history: eventsOf("op_2", actorId),
			})),
		),
	);

	expect((await pending.list()).actions).toMatchObject([
		{ actorId: "user_1", operationId: "op_2", marks: [{ fileId: "file_user_1" }] },
		{ actorId: "user_2", operationId: "op_2", marks: [{ fileId: "file_user_2" }] },
	]);
});

test("logs an operation once, and refuses a batch that changes one of its marks", async () => {
	const { marks, pending } = await open();
	const mark = await addMark(marks, "op_1");
	const before = await pending.list();

	// The first mark is already pending. The second would never be sent.
	const mixed = [mark, { ...mark, fileId: "file_new" }];
	await expect(marks.transaction(scope, (given) => given.put(mixed))).rejects.toMatchObject({
		code: "operation-reused",
	});

	expect(await marksIn(marks)).toEqual([mark]);
	expect(await pending.list()).toEqual(before);
});

test("lists marks in the order they were first added", async () => {
	const { marks } = await open();
	await addMark(marks, "op_1", { file: "z" });
	await addMark(marks, "op_2", { file: "a" });
	await addMark(marks, "op_3", { file: "m" });
	await addMark(marks, "op_4", { file: "z" });

	const files = (await marksIn(marks)).map(({ fileId }) => fileId);
	expect(files).toEqual(["file_z", "file_a", "file_m"]);
});

test("lists only the marks of the review, reviewer and comparison it is asked for", async () => {
	const { marks } = await open();
	await addMark(marks, "op_1");

	for (const other of [
		{ reviewId: "rev_2" },
		{ reviewerId: "user_2" },
		{ comparisonId: "cmp_2" },
	]) {
		expect(await marks.transaction({ ...scope, ...other }, (given) => given.list())).toEqual([]);
	}
});

test(
	"puts more marks at once than a call takes arguments",
	async () => {
		const { marks, pending } = await open();
		const mark = await addMark(marks, "op_1");
		const many = Array.from({ length: 150_000 }, (_, index) => ({
			...mark,
			fileId: `file_${index}`,
			history: eventsOf("op_2"),
		}));

		await marks.transaction(scope, (given) => given.put(many));

		const [, action] = (await pending.list()).actions;
		expect(writtenBy(action)).toHaveLength(many.length);
	},
	MANY_MARKS_TIMEOUT_MS,
);

test("acknowledges one action", async () => {
	const store = await open();
	for (const operationId of ["op_1", "op_2", "op_3"]) {
		await addMark(store.marks, operationId);
	}
	const marks = await marksIn(store.marks);

	await store.pending.acknowledge({ actorId: "user_2", operationId: "op_2" });
	expect(await operationsIn(store)).toEqual(["op_1", "op_2", "op_3"]);
	await store.pending.acknowledge({ actorId: "user_1", operationId: "op_2" });
	await store.pending.acknowledge({ actorId: "user_1", operationId: "op_2" });
	expect(await operationsIn(store)).toEqual(["op_1", "op_3"]);

	// A retry of an action that was sent finds it in the mark's history.
	await addMark(store.marks, "op_2");
	expect(await operationsIn(store)).toEqual(["op_1", "op_3"]);
	expect(await marksIn(store.marks)).toEqual(marks);
});

test("acknowledges one action during a transaction that then throws", async () => {
	const store = await open();
	await addMark(store.marks, "op_1");
	let acknowledged: Promise<void> | undefined;

	const failing = store.marks.transaction(scope, async () => {
		acknowledged = store.pending.acknowledge({ actorId: "user_1", operationId: "op_1" });
		await setTimeout(20);
		throw new Error("The disk is full.");
	});

	await expect(failing).rejects.toThrow("The disk is full.");
	await acknowledged;
	expect(await operationsIn(store)).toEqual([]);
});

test("runs after a failed transaction", async () => {
	const store = await open();
	const mark = await addMark(store.marks, "op_1");
	const fail = () =>
		store.marks.transaction(scope, async (marks) => {
			await marks.put([{ ...mark, fileId: "file_x" }]);
			throw new Error("The disk is full.");
		});

	const failing = fail();
	const next = addMark(store.marks, "op_2");
	await expect(failing).rejects.toThrow("The disk is full.");
	await next;
	await expect(fail()).rejects.toThrow("The disk is full.");
	await addMark(store.marks, "op_3");

	const files = (await marksIn(store.marks)).map(({ fileId }) => fileId);
	expect(files).toEqual(["file_op_1", "file_op_2", "file_op_3"]);
	expect(await operationsIn(store)).toEqual(["op_1", "op_2", "op_3"]);
});

test("refuses to use a transaction's marks after it has ended", async () => {
	const store = await open();
	const mark = await addMark(store.marks, "op_1");
	const kept = await store.marks.transaction(scope, async (marks) => ({ marks }));

	await expect(kept.marks.put([{ ...mark, fileId: "file_x" }])).rejects.toThrow("has ended");
	await expect(kept.marks.list()).rejects.toThrow("has ended");
	expect(await marksIn(store.marks)).toEqual([mark]);
});

test.each(["ABORT", "ROLLBACK"])("commits a mark with its action: %s", async (effect) => {
	const store = await open();
	await addMark(store.marks, "op_1");
	const before = await marksIn(store.marks);
	change(
		"log.sqlite",
		`CREATE TRIGGER full BEFORE INSERT ON operations
		BEGIN SELECT RAISE(${effect}, 'The log is full.'); END;`,
	);

	await expect(addMark(store.marks, "op_2")).rejects.toThrow("The log is full.");

	expect(await marksIn(store.marks)).toEqual(before);
	expect(await operationsIn(store)).toEqual(["op_1"]);
});

test(
	"takes two writers",
	async () => {
		const ended = await Promise.all([
			runChild("writeMany", directory, "a"),
			runChild("writeMany", directory, "b"),
		]);

		expect(ended).toEqual([
			{ code: 0, signal: null, errors: "" },
			{ code: 0, signal: null, errors: "" },
		]);
		const store = await open();
		expect(new Set(await operationsIn(store)).size).toBe(200);
		expect(await marksIn(store.marks)).toHaveLength(200);
	},
	CHILD_TIMEOUT_MS,
);

test("takes two writers in one process", async () => {
	const [first, second] = await Promise.all([open(), open()]);
	const names = Array.from({ length: 20 }, (_, index) => `op_${index}`);

	await Promise.all(names.map((name, index) => addMark((index % 2 ? first : second).marks, name)));

	expect((await operationsIn(first)).sort()).toEqual(names.sort());
});

test("keeps workspaces apart", async () => {
	const homes = [
		{ accountId: "account_1", workspaceId: "workspace_1" },
		{ accountId: "account_1", workspaceId: "workspace_2" },
		{ accountId: "account_2", workspaceId: "workspace_1" },
		// Joined without care, these IDs would read like the first pair's.
		{ accountId: "account_1workspace_1", workspaceId: "" },
	];
	const stores = await Promise.all(homes.map(open));
	const [first, ...others] = stores;
	await first?.snapshots.save(manifestOf("snap_1"), patches);
	if (first !== undefined) {
		await addMark(first.marks, "op_1");
	}

	for (const store of others) {
		expect(await store.snapshots.manifest("snap_1")).toBeUndefined();
		expect(await store.snapshots.latest(scope.comparisonId)).toBeUndefined();
		expect(await store.snapshots.patch("snap_1", "file_scheduler")).toBeUndefined();
		expect(await marksIn(store.marks)).toEqual([]);
		expect(await store.pending.list()).toEqual({ actions: [], unreadable: [] });
	}

	// The same IDs again, with content that says whose it is.
	for (const [index, store] of others.entries()) {
		const manifest = { ...manifestOf("snap_1"), evidenceIds: [`ev_${index}`] };
		await store.snapshots.save(manifest, [{ fileId: "file_scheduler", text: `${index}` }]);
		await addMark(store.marks, "op_1", { file: `${index}` });
	}
	for (const [index, store] of others.entries()) {
		expect((await store.snapshots.manifest("snap_1"))?.evidenceIds).toEqual([`ev_${index}`]);
		expect((await store.snapshots.latest(scope.comparisonId))?.evidenceIds).toEqual([
			`ev_${index}`,
		]);
		expect(await store.snapshots.patch("snap_1", "file_scheduler")).toBe(`${index}`);
		const marks = await marksIn(store.marks);
		expect(marks.map(({ fileId }) => fileId)).toEqual([`file_${index}`]);
		expect((await store.pending.list()).actions.map(writtenBy)).toEqual([marks]);
	}
	expect(await first?.snapshots.manifest("snap_1")).toEqual(manifestOf("snap_1"));
	await others[0]?.erase({ discardUnsent: true });
	expect(await first?.snapshots.patch("snap_1", "file_scheduler")).toBe(patches[0]?.text);
	expect(await others[1]?.snapshots.patch("snap_1", "file_scheduler")).toBe("1");
});

/** A closed store with one action and one snapshot. */
async function closedStore(): Promise<void> {
	const store = await open();
	await addMark(store.marks, "op_1");
	await store.snapshots.save(manifestOf("snap_1"), patches);
	await store.close();
}

/** Opening is refused as newer, with both versions in the message. */
const expectNewer = (name: string): Promise<void> => {
	const { length: latest } = name === "log.sqlite" ? logMigrations : indexMigrations;
	return expect(open()).rejects.toMatchObject({
		code: "newer-store",
		message: expect.stringMatching(
			new RegExp(String.raw`store version 9\b.*up to version ${latest}\b`),
		),
	});
};

test.each(["log.sqlite", "index.sqlite"])(
	"refuses a newer store: %s after a clean close",
	async (name) => {
		await closedStore();
		change(name, "PRAGMA user_version = 9");
		const before = filesIn(workspaceFolder(directory));

		await expectNewer(name);

		expect(filesIn(workspaceFolder(directory))).toEqual(before);
	},
);

test.each(["log.sqlite", "index.sqlite"])(
	"refuses a newer store: %s after a kill",
	async (name) => {
		await closedStore();
		expect(await runChild("raiseVersionAndDie", pathOf(name))).toMatchObject({ signal: "SIGKILL" });
		const before = filesIn(workspaceFolder(directory));
		expect(Object.keys(before)).toContain(`${name}-wal`);

		await expectNewer(name);

		expect(filesIn(workspaceFolder(directory))).toEqual(before);

		const shm = `${name}-shm`;
		rmSync(pathOf(shm));
		await expectNewer(name);
		expect(filesIn(workspaceFolder(directory))).toEqual({ ...before, [shm]: Buffer.alloc(0) });
	},
	CHILD_TIMEOUT_MS,
);

test("refuses a newer store: a newer log beside no index", async () => {
	await closedStore();
	change("log.sqlite", "PRAGMA user_version = 9");
	rmSync(pathOf("index.sqlite"));

	await expectNewer("log.sqlite");

	expect(readdirSync(workspaceFolder(directory))).toEqual(["log.sqlite"]);
});

/** The error for a record that isn't valid, which names it. */
const invalid = (name: string) => ({
	code: "invalid-record",
	message: expect.stringContaining(name),
});

test(
	"opens a store whose files another process is taking away",
	async () => {
		await closedStore();
		expect(await runChild("writeAndDie", directory)).toMatchObject({ signal: "SIGKILL" });
		// A link to nothing gives the error that SQLite gives when the `-shm` goes as it opens it.
		rmSync(pathOf("log.sqlite-shm"));
		symlinkSync("nothing", pathOf("log.sqlite-shm"));

		const opening = open();
		await setTimeout(50);
		rmSync(pathOf("log.sqlite-shm"));

		expect(await operationsIn(await opening)).toEqual(["op_1", "op_2", "op_3"]);
	},
	CHILD_TIMEOUT_MS,
);

/** Leaves a store whose process was killed, with three actions, and changes a file's `-wal`. */
async function damageWal(name: string, damage: (bytes: Buffer) => Buffer): Promise<void> {
	expect(await runChild("writeAndDie", directory)).toMatchObject({ signal: "SIGKILL" });
	const path = pathOf(`${name}-wal`);
	writeFileSync(path, damage(readFileSync(path)));
}

/** Flips every bit of one byte. */
const flip = (index: number) => (bytes: Buffer) =>
	bytes.fill((bytes[index] ?? 0) ^ 0xff, index, index + 1);

// The header's parts: how it starts, the page size, a salt and the checksum's two halves. The
// checksum of zeros is zero, so only the start gives that one away.
const walDamage: Array<[string, (bytes: Buffer) => Buffer]> = [
	["byte 0", flip(0)],
	["byte 10", flip(10)],
	["byte 16", flip(16)],
	["byte 24", flip(24)],
	["byte 31", flip(31)],
	["all zeros", (bytes) => bytes.fill(0)],
	["all text", (bytes) => bytes.fill("garbage")],
];

test.each(walDamage)(
	"rebuilds a lost index: its -wal has a damaged header, %s",
	async (_, damage) => {
		await damageWal("index.sqlite", damage);

		const store = await open();

		expect(await operationsIn(store)).toEqual(["op_1", "op_2", "op_3"]);
		expect(await store.snapshots.latest(scope.comparisonId)).toBeUndefined();
		await store.snapshots.save(manifestOf("snap_2"), patches);
		expect(await store.snapshots.latest(scope.comparisonId)).toEqual(manifestOf("snap_2"));
	},
	CHILD_TIMEOUT_MS,
);

test.each(walDamage)(
	"refuses a damaged log and leaves it as it is: its -wal has a damaged header, %s",
	async (_, damage) => {
		await damageWal("log.sqlite", damage);
		const before = filesIn(workspaceFolder(directory));

		await expect(open()).rejects.toMatchObject({
			code: "unreadable-log",
			message: expect.stringContaining(pathOf("log.sqlite")),
		});

		expect(filesIn(workspaceFolder(directory))).toEqual(before);
	},
	CHILD_TIMEOUT_MS,
);

test("opens a store whose -wal was cut off before its first commit", async () => {
	await closedStore();
	writeFileSync(pathOf("log.sqlite-wal"), "garbage");
	writeFileSync(pathOf("index.sqlite-wal"), "garbage");

	const store = await open();

	expect(await operationsIn(store)).toEqual(["op_1"]);
	expect(await store.snapshots.latest(scope.comparisonId)).toEqual(manifestOf("snap_1"));
});

test("opens a store whose -wal was written on a big-endian machine", async () => {
	await closedStore();
	// A valid header with that byte order, and the start of a commit that was cut off.
	const header = "377f0683002de218000010000000000000000001000000021604e6d8bcddce93";
	writeFileSync(pathOf("log.sqlite-wal"), Buffer.from(`${header}00`, "hex"));

	expect(await operationsIn(await open())).toEqual(["op_1"]);
});

test("names a file it can't create", async () => {
	await closedStore();
	const folder = workspaceFolder(directory);
	const path = pathOf("log.sqlite");
	rmSync(path);
	chmodSync(folder, 0o500);

	try {
		await expect(open()).rejects.toThrow(path);
	} finally {
		chmodSync(folder, 0o700);
	}
});

test("gives up on a file that stays in use, and names it", async () => {
	const store = await open();
	await addMark(store.marks, "op_1");
	const other = new DatabaseSync(pathOf("log.sqlite"));
	other.exec("BEGIN IMMEDIATE");
	// Each look at the clock is a minute after the one before.
	let minutes = 0;
	const clock = vi.spyOn(performance, "now").mockImplementation(() => ++minutes * 60_000);

	try {
		await expect(addMark(store.marks, "op_2")).rejects.toMatchObject({
			code: "busy",
			message: expect.stringContaining(pathOf("log.sqlite")),
		});
	} finally {
		clock.mockRestore();
		other.close();
	}

	expect(await operationsIn(store)).toEqual(["op_1"]);
});

test("names a file it isn't allowed to read, without waiting", async () => {
	await closedStore();
	chmodSync(pathOf("log.sqlite"), 0);

	await expect(open()).rejects.toThrow(pathOf("log.sqlite"));
});

test("closes the log when the index can't be opened", async () => {
	await closedStore();
	writeFileSync(pathOf("index.sqlite"), "");
	chmodSync(pathOf("index.sqlite"), 0o400);

	await expect(open()).rejects.toThrow("readonly");

	expect(readdirSync(workspaceFolder(directory))).not.toContain("log.sqlite-wal");
});

test("reports an invalid record on disk", async () => {
	const store = await open();
	await store.snapshots.save(manifestOf("snap_1"), patches);
	for (const operationId of ["op_1", "op_2", "op_3", "op_4", "op_5"]) {
		await addMark(store.marks, operationId);
	}
	change("index.sqlite", `UPDATE snapshots SET manifest = json_remove(manifest, '$.files')`);
	change(
		"log.sqlite",
		`UPDATE marks SET record = json_remove(record, '$.patchDigest') WHERE file_id = 'file_op_2';
		UPDATE operations SET marks = json_remove(marks, '$[0].patchDigest') WHERE operation_id = 'op_2';
		UPDATE operations SET marks = 'not JSON' WHERE operation_id = 'op_3';
		UPDATE operations SET marks = '{}' WHERE operation_id = 'op_4';`,
	);

	await expect(store.snapshots.manifest("snap_1")).rejects.toMatchObject(invalid("snap_1"));
	await expect(store.snapshots.latest(scope.comparisonId)).rejects.toMatchObject(invalid("snap_1"));
	await expect(marksIn(store.marks)).rejects.toMatchObject(invalid("file_op_2"));
	const { actions, unreadable } = await store.pending.list();
	expect(actions.map(({ operationId }) => operationId)).toEqual(["op_1", "op_5"]);
	expect(unreadable).toMatchObject([invalid("op_2"), invalid("op_3"), invalid("op_4")]);
});

test("reports an invalid record before it is written", async () => {
	const store = await open();
	const mark = await addMark(store.marks, "op_1");
	const put = (given: typeof mark) =>
		store.marks.transaction(scope, (marks) => marks.put([{ ...mark, fileId: "file_x" }, given]));

	for (const given of [
		{ ...mark, fileId: "file_bad", history: [] },
		{ ...mark, fileId: "file_bad", patchDigest: "none" },
		{ ...mark, fileId: "file_bad", reviewId: "rev_2" },
		{ ...mark, fileId: "file_bad", reviewerId: "user_2" },
		{ ...mark, fileId: "file_bad", comparisonId: "cmp_2" },
	]) {
		await expect(put(given)).rejects.toMatchObject(invalid("file_bad"));
	}
	await expect(
		store.snapshots.save({ ...manifestOf("snap_bad"), snapshotId: "" }, []),
	).rejects.toMatchObject({ code: "invalid-record" });
	expect(await marksIn(store.marks)).toEqual([mark]);
});

test("a snapshot from another major version of the contract keeps its own error", async () => {
	const store = await open();
	await store.snapshots.save(manifestOf("snap_1"), []);
	change(
		"index.sqlite",
		`UPDATE snapshots SET manifest = json_set(manifest, '$.schemaVersion', '99.0.0')`,
	);

	await expect(store.snapshots.manifest("snap_1")).rejects.toBeInstanceOf(
		IncompatibleSchemaVersionError,
	);
});

const modeOf = (path: string) => (statSync(path).mode & 0o777).toString(8);

test("keeps files private", async () => {
	directory = join(directory, "made", "on the way");
	const store = await open();
	await addMark(store.marks, "op_1");
	await store.snapshots.save(manifestOf("snap_1"), patches);
	const folder = workspaceFolder(directory);

	expect([directory, join(directory, ".."), folder].map(modeOf)).toEqual(["700", "700", "700"]);
	const names = readdirSync(folder).sort();
	expect(names).toEqual([
		"index.sqlite",
		"index.sqlite-shm",
		"index.sqlite-wal",
		"log.sqlite",
		"log.sqlite-shm",
		"log.sqlite-wal",
	]);
	expect(names.map((name) => modeOf(join(folder, name)))).toEqual(names.map(() => "600"));
});

test("erase removes everything, and refuses while an action is unsent", async () => {
	const store = await open();
	await store.snapshots.save(manifestOf("snap_1"), patches);
	const mark = await addMark(store.marks, "op_1");

	await expect(store.erase()).rejects.toMatchObject({ code: "unsent-actions" });
	await expect(store.erase({ discardUnsent: false })).rejects.toMatchObject({
		code: "unsent-actions",
	});
	expect(await marksIn(store.marks)).toEqual([mark]);
	expect(await operationsIn(store)).toEqual(["op_1"]);
	expect(await store.snapshots.manifest("snap_1")).toEqual(manifestOf("snap_1"));

	await store.erase({ discardUnsent: true });

	expect(await marksIn(store.marks)).toEqual([]);
	expect(await operationsIn(store)).toEqual([]);
	expect(await store.snapshots.manifest("snap_1")).toBeUndefined();
	const files = Object.values(filesIn(workspaceFolder(directory)));
	expect(files.some((bytes) => bytes.includes("file_op_1") || bytes.includes(SECRET))).toBe(false);

	await addMark(store.marks, "op_2");
	await store.pending.acknowledge({ actorId: "user_1", operationId: "op_2" });
	await store.erase();
	expect(await marksIn(store.marks)).toEqual([]);
});

test("erase removes the snapshots while another connection still reads the log", async () => {
	const store = await open();
	await store.snapshots.save(manifestOf("snap_1"), patches);
	await addMark(store.marks, "op_1");
	const reader = new DatabaseSync(pathOf("log.sqlite"));
	reader.exec("BEGIN; SELECT count(*) FROM marks;");

	const erased = store.erase({ discardUnsent: true });
	await setTimeout(200);
	expect(holdsSecret()).toBe(false);
	reader.close();

	await erased;
	const files = Object.values(filesIn(workspaceFolder(directory)));
	expect(files.some((bytes) => bytes.includes("file_op_1"))).toBe(false);
});
