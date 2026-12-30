import type { BookedRun, Connection } from "../storage/database";

/** What a process needs to reserve a booked run and start it. */
export type DueRun = Pick<BookedRun, "jobId" | "failures">;

/** How many runs one look at the table gives, so one process never takes them all. */
const batchSize = 20;

let connection: Connection | undefined;

/** Gives the queries of this module their connection. */
export function readFrom(from: Connection): void {
	connection = from;
}

/** The runs whose time has come and that nobody reserved, the oldest first. */
export async function listDue(now: Date): Promise<Array<DueRun>> {
	if (connection === undefined) {
		throw new Error("Call readFrom() before the first query.");
	}
	return connection.select(
		"SELECT * FROM booked_runs WHERE due_at <= ? AND reserved_by IS NULL ORDER BY due_at LIMIT ?",
		[now.toISOString(), batchSize],
	);
}
