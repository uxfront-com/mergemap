/** A run that waits for a process to pick it up. */
export interface BookedRun {
	jobId: string;
	dueAt: Date;
}

/** The part of a database driver this module uses. */
export interface Connection {
	execute(sql: string): Promise<void>;
	select(sql: string, parameters: Array<string | number>): Promise<Array<BookedRun>>;
	write(sql: string, parameters: Array<string | number>): Promise<void>;
}

let connection: Connection | undefined;

function connected(): Connection {
	if (connection === undefined) {
		throw new Error("Call open() before the first query.");
	}
	return connection;
}

/** Opens the store. */
async function open(to: Connection): Promise<void> {
	connection = to;
}

/** Saves a run for later, in place of any run the job already had booked. */
async function book({ jobId, dueAt }: BookedRun): Promise<void> {
	await connected().write(
		"REPLACE INTO booked_runs (job_id, due_at) VALUES (?, ?)",
		[jobId, dueAt.toISOString()],
	);
}

export const runStore = { open, book };
