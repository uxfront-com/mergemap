import { readFile } from "node:fs/promises";

import type { Job } from "../execution/job";

/** A row of the `jobs` table. */
export interface JobRow {
	id: string;
	workflow_id: string;
	attempt: number;
	retry_at: Date | null;
	cancelled_at: Date | null;
}

/** The one table this module reads and writes. */
export interface JobsTable {
	get(id: string): Promise<JobRow | undefined>;
	update(id: string, values: Partial<JobRow>): Promise<void>;
	run(statement: string): Promise<void>;
}

let jobs: JobsTable | undefined;

function table(): JobsTable {
	if (jobs === undefined) {
		throw new Error("The database is not connected.");
	}
	return jobs;
}

/** Connects the module to a table, and applies the retry migration to it. */
async function connect(connection: JobsTable): Promise<void> {
	jobs = connection;
	const migration = await readFile(new URL("./migration.sql", import.meta.url), "utf8");
	await connection.run(migration);
}

function toJob(row: JobRow): Pick<Job, "id" | "workflowId" | "attempt" | "cancelledAt"> {
	return {
		id: row.id,
		workflowId: row.workflow_id,
		attempt: row.attempt,
		cancelledAt: row.cancelled_at ?? undefined,
	};
}

/**
 * Claims a job's next attempt for one worker. Returns the job as it was before the claim, or
 * null when another worker already took this attempt.
 */
async function claim(
	id: string,
	attempt: number,
): Promise<Pick<Job, "id" | "workflowId" | "attempt" | "cancelledAt"> | null> {
	const row = await table().get(id);
	if (row === undefined) {
		return null;
	}
	if (row.attempt !== attempt) {
		return null;
	}
	await table().update(id, { attempt: attempt + 1, retry_at: null });
	return toJob(row);
}

/** Sets when a job's next attempt may be claimed. */
async function delay(id: string, until: Date): Promise<void> {
	await table().update(id, { retry_at: until });
}

export const database = { connect, claim, delay };
