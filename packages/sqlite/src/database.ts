import { accessSync, closeSync, constants, existsSync, openSync, readSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { StoreError } from "./error";

// SQLite's result codes: https://sqlite.org/rescode.html.
const SQLITE_BUSY = 5;
const SQLITE_CORRUPT = 11;
const SQLITE_CANTOPEN = 14;
const SQLITE_NOTADB = 26;
const SQLITE_READONLY_RECOVERY = 264;

// The header of a `-wal`: https://sqlite.org/fileformat2.html#walformat.
const WAL_HEADER_BYTES = 32;
/** What the header's checksum covers, and where the checksum is. */
const WAL_CHECKED_BYTES = 24;
/** How a `-wal` starts. The last bit says that its checksum reads big-endian words. */
const WAL_MAGIC = 0x37_7f_06_82;

/** How long a call waits for a file that another connection is using. */
const PATIENCE_MS = 10_000;
const LONGEST_PAUSE_MS = 10;

const OWNER_ONLY = 0o600;

/** A connection, for the work a `DatabaseFile` is given. */
export type Database = DatabaseSync;

/** How one database file is set up. */
export interface FileSetup {
	/** The pragmas that say what a commit survives. */
	settings: string;
	/** Whether to keep every other connection out while the file is open. */
	alone?: boolean;
	/** What brings the file from each version to the next. Its length is the latest version. */
	migrations: Array<string>;
}

/** SQLite's own code for an error, or nothing when the error isn't SQLite's. */
const codeOf = (error: unknown): number | undefined =>
	error instanceof Error && "errcode" in error && typeof error.errcode === "number"
		? error.errcode
		: undefined;

/** The code without the detail an extended one carries in its higher bits. */
const primaryCodeOf = (error: unknown): number => (codeOf(error) ?? 0) & 255;

/** An error for what SQLite reports in a row and doesn't throw. */
const failure = (errcode: number, message: string): Error =>
	Object.assign(new Error(message), { errcode });

const isBusy = (error: unknown): boolean => primaryCodeOf(error) === SQLITE_BUSY;

/** Whether an error says that a file's content is damaged, or isn't a database. */
export const isDamage = (error: unknown): boolean =>
	[SQLITE_CORRUPT, SQLITE_NOTADB].includes(primaryCodeOf(error));

/**
 * Runs `attempt` again while it fails for a reason that `passes`, then throws what it failed with,
 * or what `givenUp` makes of that. The wait lets other work run:
 * SQLite's own timeout blocks the event loop, so two stores on one file in one process would
 * wait for each other forever.
 */
async function retry<T>(
	attempt: () => T,
	passes: (error: unknown) => boolean,
	givenUp?: (error: unknown) => Error | undefined,
): Promise<T> {
	const deadline = performance.now() + PATIENCE_MS;
	for (;;) {
		try {
			return attempt();
		} catch (error) {
			if (!passes(error)) {
				throw error;
			}
			if (performance.now() > deadline) {
				throw givenUp?.(error) ?? error;
			}
		}
		await setTimeout(1 + Math.random() * (LONGEST_PAUSE_MS - 1));
	}
}

const stillInUse = (
	path: string,
	cause: unknown,
	consequence = "Nothing was changed.",
): StoreError =>
	new StoreError(
		"busy",
		`${path} was in use for more than ${PATIENCE_MS / 1000} seconds. ${consequence}`,
		{ cause },
	);

/** Runs `attempt` once no other connection is in its way. */
const whenFree = <T>(path: string, attempt: () => T, consequence?: string): Promise<T> =>
	retry(attempt, isBusy, (cause) => stillInUse(path, cause, consequence));

const hasCode = (error: unknown, code: string): boolean =>
	error instanceof Error && "code" in error && error.code === code;

/**
 * Creates an empty file for its owner only, unless there is one. It never opens a file that
 * exists: closing it again would drop the locks this process holds on it through SQLite.
 */
function createPrivately(path: string): void {
	try {
		closeSync(openSync(path, "wx", OWNER_ONLY));
	} catch (error) {
		if (!hasCode(error, "EEXIST")) {
			throw error;
		}
	}
}

/** Whether a `-wal` header has the start and the checksum that SQLite gives it. */
function isWalHeader(header: Buffer): boolean {
	const magic = header.readUInt32BE(0);
	if (magic !== WAL_MAGIC && magic !== WAL_MAGIC + 1) {
		return false;
	}
	const wordAt = (offset: number): number =>
		magic === WAL_MAGIC ? header.readUInt32LE(offset) : header.readUInt32BE(offset);
	let [first, second] = [0, 0];
	for (let offset = 0; offset < WAL_CHECKED_BYTES; offset += 8) {
		first = (first + wordAt(offset) + second) >>> 0;
		second = (second + wordAt(offset + 4) + first) >>> 0;
	}
	return (
		header.readUInt32BE(WAL_CHECKED_BYTES) === first &&
		header.readUInt32BE(WAL_CHECKED_BYTES + 4) === second
	);
}

/**
 * What a file's `-wal` holds. SQLite flushes the header before it writes a commit after it, so a
 * `-wal` that is no longer than its header has none. One with a damaged header may hold commits,
 * and SQLite would skip them all without an error.
 */
function readWal(path: string): "no commits" | "commits" | "damage" {
	// One more byte than the header says whether anything follows it.
	const start = Buffer.alloc(WAL_HEADER_BYTES + 1);
	try {
		const wal = openSync(`${path}-wal`, "r");
		try {
			if (readSync(wal, start) <= WAL_HEADER_BYTES) {
				return "no commits";
			}
		} finally {
			closeSync(wal);
		}
	} catch (error) {
		if (hasCode(error, "ENOENT")) {
			return "no commits";
		}
		throw error;
	}
	return isWalHeader(start) ? "commits" : "damage";
}

const versionOf = (database: Database): number =>
	Number(database.prepare("PRAGMA user_version").get()?.user_version);

function refuseNewer(path: string, version: number, { migrations }: FileSetup): void {
	if (version > migrations.length) {
		throw new StoreError(
			"newer-store",
			`${path} has store version ${version}, and this Mergemap reads up to version ${migrations.length}. Update Mergemap to open it.`,
		);
	}
}

/** Reads a file's version without changing a byte of the file, its `-wal` or its `-shm`. */
function peekVersion(path: string): number {
	const url = pathToFileURL(path);
	if (readWal(path) === "commits") {
		// The version may be in the `-wal` only. `readonly_shm` keeps SQLite from rewriting the
		// `-shm`, and needs one to be there.
		createPrivately(`${path}-shm`);
		url.search = "mode=ro&readonly_shm=1";
	} else {
		// Any other way to read leaves a new `-wal` and `-shm` behind.
		url.search = "immutable=1";
	}
	const database = new DatabaseSync(url, { readOnly: true, timeout: 0 });
	try {
		return versionOf(database);
	} finally {
		database.close();
	}
}

/**
 * Refuses a file that a newer Mergemap wrote, and leaves it as it was.
 *
 * @throws StoreError `newer-store`, or SQLite's own error for a damaged file.
 */
export async function checkVersion(path: string, setup: FileSetup): Promise<void> {
	if (!existsSync(path)) {
		return;
	}
	// SQLite's own error names no file, and is one that `retry` waits on.
	accessSync(path, constants.R_OK);
	// Another process that closes the file takes its `-wal` and `-shm` away, perhaps just after
	// `peekVersion` looked for them. The next attempt looks again.
	const version = await retry(
		() => peekVersion(path),
		(error) =>
			isBusy(error) ||
			codeOf(error) === SQLITE_READONLY_RECOVERY ||
			primaryCodeOf(error) === SQLITE_CANTOPEN,
		// A connection that has the file alone keeps every other one out for as long as it's open.
		(error) => (isBusy(error) ? stillInUse(path, error) : undefined),
	);
	refuseNewer(path, version, setup);
}

/** An open database file. What it is asked to do runs one at a time, in the order it was asked. */
export class DatabaseFile {
	#last: Promise<unknown> = Promise.resolve();
	readonly #database: DatabaseSync;

	private constructor(readonly path: string) {
		this.#database = new DatabaseSync(path, { timeout: 0 });
	}

	/**
	 * Opens a file, or creates it, and brings it to the latest version.
	 *
	 * @throws An error that `isDamage` accepts, when the file is damaged.
	 */
	static async open(path: string, setup: FileSetup): Promise<DatabaseFile> {
		if (readWal(path) === "damage") {
			throw failure(SQLITE_CORRUPT, `${path}-wal has a damaged header.`);
		}
		createPrivately(path);
		const file = new DatabaseFile(path);
		try {
			await file.run((database) => {
				// SQLite takes the file for itself only when the mode is set before its first read.
				const mode = setup.alone ? "PRAGMA locking_mode = EXCLUSIVE; " : "";
				database.exec(`${mode}PRAGMA journal_mode = WAL; ${setup.settings}`);
				const result = database.prepare("PRAGMA quick_check(1)").get()?.quick_check;
				if (result !== "ok") {
					throw failure(SQLITE_CORRUPT, `${path} is damaged: ${result}`);
				}
			});
			await file.#migrate(setup);
		} catch (error) {
			await file.close();
			throw error;
		}
		return file;
	}

	async #migrate(setup: FileSetup): Promise<void> {
		const { migrations } = setup;
		if ((await this.run(versionOf)) === migrations.length) {
			return;
		}
		await this.transaction((database) => {
			// Another process may have migrated the file since.
			const version = versionOf(database);
			refuseNewer(this.path, version, setup);
			for (const migration of migrations.slice(version)) {
				database.exec(migration);
			}
			database.exec(`PRAGMA user_version = ${migrations.length}`);
		});
	}

	/** Waits for its turn. A turn that fails doesn't stop the next one. */
	#turn<T>(work: () => Promise<T>): Promise<T> {
		const next = this.#last.then(work);
		this.#last = next.catch(() => undefined);
		return next;
	}

	/** Runs a read, or one statement that writes. It runs again from its start while the file is busy. */
	run<T>(work: (database: Database) => T, consequence?: string): Promise<T> {
		return this.#turn(() => whenFree(this.path, () => work(this.#database), consequence));
	}

	/** Runs `work` once, so that its reads and writes land together or not at all. */
	transaction<T>(work: (database: Database) => T | Promise<T>): Promise<T> {
		const database = this.#database;
		return this.#turn(async () => {
			await whenFree(this.path, () => database.exec("BEGIN IMMEDIATE"));
			try {
				const result = await work(database);
				database.exec("COMMIT");
				return result;
			} catch (error) {
				// SQLite has already rolled back after some errors, like a full disk.
				if (database.isTransaction) {
					database.exec("ROLLBACK");
				}
				throw error;
			}
		});
	}

	/** Rewrites the files, so that no text of a deleted row stays in them. */
	async scrub(): Promise<void> {
		const consequence = "The data is deleted, but some of its text may still be on disk.";
		await this.run((database) => database.exec("VACUUM"), consequence);
		await this.run((database) => {
			// While another connection reads, the checkpoint says so in its row and doesn't throw.
			const result = database.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
			if (result?.busy !== 0) {
				throw failure(SQLITE_BUSY, "Another connection is reading.");
			}
		}, consequence);
	}

	/** Closes the file once everything it was asked to do is done. Closing it again does nothing. */
	close(): Promise<void> {
		return this.#turn(async () => {
			if (this.#database.isOpen) {
				this.#database.close();
			}
		});
	}
}
