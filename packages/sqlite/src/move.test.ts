import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, test } from "vitest";
import type { TestContext } from "vitest";

import { moveStore, openStore } from "./store";
import type { LocalStore, StoreLocation } from "./store";
import {
	addMark,
	locationIn,
	manifestOf,
	marksIn,
	movedLocationIn,
	runChild,
	temporaryFolder,
	workspaceFolder,
} from "./test-support";

/** Longer than a store waits for one that is in use, and than a child process takes. */
const TIME_LIMIT = 30_000;

/** A folder of the test's own, so the two tests that wait for a store can wait at the same time. */
function setup({ onTestFinished }: Pick<TestContext, "onTestFinished">) {
	const { directory, remove } = temporaryFolder();
	const opened: Array<LocalStore> = [];
	onTestFinished(async () => {
		await Promise.all(opened.map((store) => store.close()));
		remove();
	});
	return {
		directory,
		from: locationIn(directory),
		to: movedLocationIn(directory),
		async open(...given: Parameters<typeof openStore>): Promise<LocalStore> {
			const store = await openStore(...given);
			opened.push(store);
			return store;
		},
	};
}

/** Marks a file in a store, and closes it. */
async function work(location: StoreLocation, operationId: string): Promise<void> {
	const store = await openStore(location);
	await store.snapshots.save(manifestOf("snap_1"), []);
	await addMark(store.marks, operationId);
	await store.close();
}

/** The files marked in a store, which is closed again. */
async function markedIn(location: StoreLocation): Promise<Array<string>> {
	const store = await openStore(location);
	const marks = await marksIn(store.marks);
	await store.close();
	return marks.map(({ fileId }) => fileId);
}

test.concurrent("C11: a store moves whole, and leaves nothing at its old place", async (context) => {
	const { directory, from, to, open } = setup(context);
	await work(from, "op_1");

	expect(await moveStore(from, to)).toBe("moved");

	expect(readdirSync(directory)).toHaveLength(1);
	const store = await open(to);
	expect((await marksIn(store.marks)).map(({ fileId }) => fileId)).toEqual(["file_op_1"]);
	expect((await store.pending.list()).actions).toHaveLength(1);
	expect(await store.snapshots.manifest("snap_1")).toEqual(manifestOf("snap_1"));
	expect(await moveStore(from, to)).toBe("nothing");
});

test.concurrent("C11: a store takes the place of an empty one, and never of one with work", async (context) => {
	const { from, to } = setup(context);
	await work(to, "op_erased");
	const erased = await openStore(to);
	await erased.erase({ discardUnsent: true });
	await erased.close();
	await work(from, "op_1");

	expect(await moveStore(from, to)).toBe("moved");
	expect(await markedIn(to)).toEqual(["file_op_1"]);

	await work(from, "op_2");
	expect(await moveStore(from, to)).toBe("occupied");
	expect([await markedIn(from), await markedIn(to)]).toEqual([["file_op_2"], ["file_op_1"]]);
});

test.concurrent.for([
	["marks", "(1, 'r', 'u', 'c', 'f', '{}')"],
	["operations", "(1, 'u', 'op', '[]')"],
	["events", "('r', 1, 'u', 'op', '{}')"],
	["drafts", "(1, 'r', 'u', 'c', 'p', '{}')"],
	["reviews", "('r', 'snap_1')"],
	["comparisons", "(1, 'r', 'snap_1', NULL, NULL, NULL)"],
])("C11: one row in %s alone is work, which no move replaces", async ([table, row], context) => {
	const { directory, from, to } = setup(context);
	await (await openStore(to)).close();
	const path = join(workspaceFolder(directory), "log.sqlite");
	const database = new DatabaseSync(path);
	database.exec(`INSERT INTO ${table} VALUES ${row}`);
	database.close();
	await work(from, "op_1");

	expect(await moveStore(from, to)).toBe("occupied");
	expect(existsSync(path)).toBe(true);
});

test.concurrent("C11: an empty store has nothing to move to a place with work", async (context) => {
	const { from, to } = setup(context);
	await (await openStore(from)).close();
	await work(to, "op_1");

	expect(await moveStore(from, to)).toBe("nothing");
	expect(await markedIn(to)).toEqual(["file_op_1"]);
});

test.concurrent(
	"C11: a store in use stays where it is",
	{ timeout: TIME_LIMIT },
	async (context) => {
		const { from, to, open } = setup(context);
		await work(from, "op_1");
		const review = await open(from);

		await expect(moveStore(from, to)).rejects.toMatchObject({ code: "busy" });

		await addMark(review.marks, "op_2");
		await review.close();
		expect(await moveStore(from, to)).toBe("moved");
		expect(await markedIn(to)).toEqual(["file_op_1", "file_op_2"]);
	},
);

test.concurrent.for([
	["before", "moved"],
	["after", "nothing"],
])(
	"C11: a move killed just %s the rename loses nothing",
	{ timeout: TIME_LIMIT },
	async ([moment, next], context) => {
		const { directory, from, to } = setup(context);
		await work(from, "op_1");

		expect(await runChild("dieMoving", directory, moment)).toMatchObject({ signal: "SIGKILL" });

		expect(await moveStore(from, to)).toBe(next);
		expect(await markedIn(to)).toEqual(["file_op_1"]);
	},
);

test.concurrent("C11: of several moves at once, one moves the store and none loses it", async (context) => {
	const { from, to } = setup(context);
	await work(from, "op_1");

	const results = await Promise.allSettled([1, 2, 3].map(() => moveStore(from, to)));

	expect(results.filter((one) => one.status === "fulfilled" && one.value === "moved")).toHaveLength(
		1,
	);
	expect(await markedIn(to)).toEqual(["file_op_1"]);
});

test.concurrent(
	"C13: a store opened alone keeps every other one out until it's closed",
	{ timeout: TIME_LIMIT },
	async (context) => {
		const { from, open } = setup(context);
		await work(from, "op_1");
		const store = await open(from, { alone: true });
		// A write puts a commit in the `-wal`, which a newcomer has to read to learn the version.
		await addMark(store.marks, "op_2");

		await expect(openStore(from)).rejects.toMatchObject({ code: "busy" });

		await store.close();
		expect(await markedIn(from)).toEqual(["file_op_1", "file_op_2"]);
	},
);
