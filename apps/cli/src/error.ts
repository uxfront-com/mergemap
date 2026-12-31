import { AnalyzerError } from "@mergemap/analyzer";
import { IncompatibleSchemaVersionError } from "@mergemap/contracts";
import { GitError } from "@mergemap/git";
import { SnapshotError } from "@mergemap/snapshot";
import { StoreError } from "@mergemap/sqlite";

/** Something the person who ran the command can change. Its message says what. */
export class CommandError extends Error {
	override readonly name = "CommandError";
}

/** The errors whose message is written for a person. */
const written = new Set<unknown>([
	CommandError,
	GitError,
	SnapshotError,
	AnalyzerError,
	StoreError,
	IncompatibleSchemaVersionError,
]);

const isWritten = (error: unknown): error is Error =>
	typeof error === "object" && error !== null && written.has(error.constructor);

/** What to tell a person about an error. */
export const messageOf = (error: unknown): string =>
	isWritten(error)
		? error.message
		: "Something went wrong in Mergemap. Run it again with MERGEMAP_DEBUG=1 to see where.";
