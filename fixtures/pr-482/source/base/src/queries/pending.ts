import type { BookedRun, Connection } from "../storage/database";

/** What a process needs to start a booked run. */
export type DueRun = Pick<BookedRun, "jobId">;

let connection: Connection | undefined;

/** Gives the queries of this module their connection. */
export function readFrom(from: Connection): void {
	connection = from;
}

/** The runs whose time has come, the oldest first. */
export async function listDue(now: Date): Promise<Array<DueRun>> {
	if (connection === undefined) {
		throw new Error("Call readFrom() before the first query.");
	}
	return connection.select(
		"SELECT * FROM booked_runs WHERE due_at <= ? ORDER BY due_at",
		[now.toISOString()],
	);
}
