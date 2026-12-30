import { readFile } from "node:fs/promises";

/** A run that waits for a process to pick it up. */
export interface BookedRun {
	jobId: string;
	/** How many runs of the job failed before this one. */
	failures: number;
	dueAt: Date;
	reservedBy?: string;
}

/** The part of a database driver this module uses. */
export interface Connection {
	execute(sql: string): Promise<void>;
	select(sql: string, parameters: Array<string | number>): Promise<Array<BookedRun>>;
	write(sql: string, parameters: Array<string | number>): Promise<void>;
}

const processId = `${process.pid}-${Date.now()}`;

let connection: Connection | undefined;

function connected(): Connection {
	if (connection === undefined) {
		throw new Error("Call open() before the first query.");
	}
	return connection;
}

/** Opens the store, and adds the columns a retry needs when they aren't there yet. */
async function open(to: Connection): Promise<void> {
	const migration = new URL("./migration.sql", import.meta.url);
	await to.execute(await readFile(migration, "utf8"));
	connection = to;
}

/** Saves a run for later, in place of any run the job already had booked. */
async function book({ jobId, failures, dueAt }: BookedRun): Promise<void> {
	await connected().write(
		"REPLACE INTO booked_runs (job_id, failures, due_at) VALUES (?, ?, ?)",
		[jobId, failures, dueAt.toISOString()],
	);
}

/**
 * Reserves a booked run for this process, and says whether it got it. A run that is already
 * reserved, or that was booked again since, stays as it is.
 */
async function reserve(jobId: string, failures: number): Promise<boolean> {
	const found = await connected().select(
		"SELECT * FROM booked_runs WHERE job_id = ? AND failures = ?",
		[jobId, failures],
	);

	const [booked] = found;

	// Free when nobody's name is on it.
	const free = booked !== undefined && booked.reservedBy === undefined;
	if (free) {
		await connected().write(
			"UPDATE booked_runs SET reserved_by = ? WHERE job_id = ?",
			[processId, jobId],
		);
	}
	return free;
}

export const runStore = { open, book, reserve };
