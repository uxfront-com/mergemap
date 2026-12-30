import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, expect, test } from "vitest";

import { DatabaseFile, isDamage } from "./database";
import { indexMigrations, logMigrations } from "./migrations";
import { openStore } from "./store";
import { addMark, locationIn, temporaryFolder, workspaceFolder } from "./test-support";

let directory: string;
let remove: () => void;

beforeEach(() => {
	({ directory, remove } = temporaryFolder());
});
afterEach(() => remove());

const ADD_NOTE = "ALTER TABLE operations ADD COLUMN note TEXT NOT NULL DEFAULT 'none';";

/** A store at the first version, closed, with one unsent action. Gives its log's path. */
async function storeWithAction(): Promise<string> {
	const store = await openStore(locationIn(directory));
	await addMark(store.marks, "op_1");
	await store.close();
	return join(workspaceFolder(directory), "log.sqlite");
}

/** What a second connection reads from a file. */
function read(path: string, query: string) {
	const database = new DatabaseSync(path);
	try {
		return database.prepare(query).all();
	} finally {
		database.close();
	}
}

test.each([
	["log.sqlite", logMigrations],
	["index.sqlite", indexMigrations],
])("migrates each file: %s applies each migration once", async (name, migrations) => {
	const path = join(directory, name);
	// Each migration can run once only: a second `CREATE TABLE` or `ADD COLUMN` fails.
	const longer = [...migrations, "CREATE TABLE later (id INTEGER PRIMARY KEY) STRICT;"];

	await (await DatabaseFile.open(path, { settings: "", migrations })).close();
	expect(read(path, "PRAGMA user_version")).toEqual([{ user_version: migrations.length }]);
	await (await DatabaseFile.open(path, { settings: "", migrations })).close();
	await (await DatabaseFile.open(path, { settings: "", migrations: longer })).close();
	await (await DatabaseFile.open(path, { settings: "", migrations: longer })).close();

	expect(read(path, "PRAGMA user_version")).toEqual([{ user_version: longer.length }]);
	expect(read(path, "SELECT * FROM later")).toEqual([]);
});

test("migrates each file: an unsent action stays through a later migration", async () => {
	const path = await storeWithAction();
	const before = read(path, "SELECT actor_id, operation_id, marks FROM operations");

	const migrations = [...logMigrations, ADD_NOTE];
	await (await DatabaseFile.open(path, { settings: "", migrations })).close();

	expect(before).toHaveLength(1);
	expect(read(path, "SELECT * FROM operations")).toEqual([
		{ sequence: 1, ...before[0], note: "none" },
	]);
});

test("undoes a failed migration", async () => {
	const path = await storeWithAction();
	const migrations = [...logMigrations, `${ADD_NOTE} INSERT INTO missing VALUES (1);`];

	await expect(DatabaseFile.open(path, { settings: "", migrations })).rejects.toThrow("missing");

	expect(read(path, "PRAGMA user_version")).toEqual([{ user_version: logMigrations.length }]);
	const store = await openStore(locationIn(directory));
	expect((await store.pending.list()).actions).toMatchObject([{ operationId: "op_1" }]);
	await addMark(store.marks, "op_2");
	await store.close();
});

test("migrates each file: one that became newer after its version was checked stays as it is", async () => {
	const path = await storeWithAction();
	const newer = [...logMigrations, ADD_NOTE];
	await (await DatabaseFile.open(path, { settings: "", migrations: newer })).close();

	await expect(
		DatabaseFile.open(path, { settings: "", migrations: logMigrations }),
	).rejects.toMatchObject({ code: "newer-store" });

	expect(read(path, "PRAGMA user_version")).toEqual([{ user_version: newer.length }]);
});

const errorOf = (errcode: number) => Object.assign(new Error("SQLite"), { errcode });

test("isDamage reads SQLite's extended codes too", () => {
	// `SQLITE_CORRUPT`, `SQLITE_CORRUPT_INDEX` and `SQLITE_NOTADB`.
	expect([11, 779, 26].map(errorOf).every(isDamage)).toBe(true);
	// `SQLITE_IOERR`, `SQLITE_BUSY` and an error that isn't SQLite's.
	expect([errorOf(10), errorOf(5), new Error("other")].some(isDamage)).toBe(false);
});
