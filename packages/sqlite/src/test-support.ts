import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SCHEMA_VERSION } from "@mergemap/contracts";
import type { FileChange, ReviewMark, SnapshotManifest } from "@mergemap/contracts";
import { markFile } from "@mergemap/review";
import type { MarkStore } from "@mergemap/review";

import type { StoreLocation } from "./store";

export const scope = { reviewId: "rev_1", reviewerId: "user_1", comparisonId: "cmp_482" };

const digestOf = (digit: string): string => `sha256:${digit.repeat(64)}`;

/** A new folder for one test, and how to remove it. */
export function temporaryFolder() {
	const directory = mkdtempSync(join(tmpdir(), "mergemap-sqlite-"));
	return { directory, remove: () => rmSync(directory, { recursive: true, force: true }) };
}

export const locationIn = (directory: string): StoreLocation => ({
	directory,
	accountId: "account_1",
	workspaceId: "workspace_1",
});

/** Where a test moves the store of `locationIn` to. */
export const movedLocationIn = (directory: string): StoreLocation => ({
	directory,
	accountId: "account_2",
	workspaceId: "workspace_2",
});

/** The folder of the only workspace under a directory. */
export function workspaceFolder(directory: string): string {
	const [name = ""] = readdirSync(directory);
	return join(directory, name);
}

/** Every file of a folder, by name. */
export const filesIn = (folder: string): Record<string, Buffer> =>
	Object.fromEntries(
		readdirSync(folder)
			.sort()
			.map((name) => [name, readFileSync(join(folder, name))]),
	);

/** A changed file with a complete patch. */
export function fileChange(fileId: string): FileChange {
	return {
		fileId,
		oldPath: `src/${fileId}.ts`,
		newPath: `src/${fileId}.ts`,
		oldBlob: "1".repeat(40),
		newBlob: "2".repeat(40),
		oldMode: "100644",
		newMode: "100644",
		status: "modified",
		patch: "complete",
		patchDigest: digestOf("3"),
		ownerIds: [],
		coverage: "complete",
	};
}

/** Marks one file by hand, which is one action. */
export function addMark(
	store: MarkStore,
	operationId: string,
	{ actorId = scope.reviewerId, file = operationId } = {},
): Promise<ReviewMark> {
	return markFile(
		{
			reviewId: scope.reviewId,
			reviewerId: scope.reviewerId,
			actorId,
			operationId,
			at: "2026-01-05T10:00:00Z",
			contextDigest: digestOf("5"),
		},
		fileChange(`file_${file}`),
		scope.comparisonId,
		store,
	);
}

export const marksIn = (store: MarkStore): Promise<Array<ReviewMark>> =>
	store.transaction(scope, (marks) => marks.list());

export function manifestOf(
	snapshotId: string,
	comparisonId = scope.comparisonId,
): SnapshotManifest {
	return {
		schemaVersion: SCHEMA_VERSION,
		snapshotId,
		comparison: {
			id: comparisonId,
			repositoryId: "repo_1",
			targetTip: "a".repeat(40),
			base: "b".repeat(40),
			head: "c".repeat(40),
			method: "merge-base",
			permissions: { base: "full", head: "full" },
			engineVersion: "0.1.0",
			configurationVersion: "1",
			schemaVersion: SCHEMA_VERSION,
		},
		analyzers: [],
		systems: [],
		subsystems: [],
		files: [fileChange("file_scheduler"), fileChange("file_queue")],
		unchangedFiles: [],
		edges: [],
		coverage: [],
		evidenceIds: [],
	};
}

/** Runs a task of `child.ts` in another process, and gives how that process ended. */
export function runChild(
	...task: [name: string, directory: string, argument?: string]
): Promise<{ code: number | null; signal: NodeJS.Signals | null; errors: string }> {
	return new Promise((resolve) => {
		const child = execFile(
			process.execPath,
			[join(import.meta.dirname, "run-child.mjs"), ...task.filter((part) => part !== undefined)],
			(_error, _output, errors) =>
				resolve({ code: child.exitCode, signal: child.signalCode, errors }),
		);
	});
}
