import type { FileChange, SnapshotManifest } from "@mergemap/contracts";

import type { ReviewEdge } from "./edge-change";

const objectId = (digit: string): string => digit.repeat(40);

/** A modified file at a path, owned by these subsystems. */
export function fileChange(fileId: string, path: string, ownerIds: Array<string>): FileChange {
	return {
		fileId,
		oldPath: path,
		newPath: path,
		oldBlob: objectId("1"),
		newBlob: objectId("2"),
		oldMode: "100644",
		newMode: "100644",
		status: "modified",
		patch: "complete",
		patchDigest: `sha256:${"3".repeat(64)}`,
		ownerIds,
		coverage: "complete",
	};
}

/** An edge between two files, a resolved import the change kept unless a field says otherwise. */
export function edge(
	id: string,
	sourceFileId: string,
	targetFileId: string,
	fields: Partial<ReviewEdge> = {},
): ReviewEdge {
	return {
		id,
		kind: "imports",
		sourceFileId,
		target: { kind: "file", fileId: targetFileId },
		status: "resolved",
		producer: { id: "typescript", version: "0.1.0" },
		anchors: [],
		change: "kept",
		...fields,
	};
}

/**
 * Two systems and three subsystems. The scheduler imports the database, one file has two owners
 * in one system, one has two owners in two systems, and one has none.
 */
export const manifest: SnapshotManifest & { edges: Array<ReviewEdge> } = {
	schemaVersion: "5.0.0",
	snapshotId: "snap_1",
	comparison: {
		id: "cmp_1",
		repositoryId: "repo_1",
		targetTip: objectId("a"),
		base: objectId("b"),
		head: objectId("c"),
		method: "merge-base",
		permissions: { base: "full", head: "full" },
		engineVersion: "0.1.0",
		configurationVersion: "1",
		schemaVersion: "5.0.0",
	},
	analyzers: [{ id: "typescript", version: "0.1.0" }],
	systems: [
		{ id: "sys_core", name: "Core Engine" },
		{ id: "sys_data", name: "Data Layer" },
	],
	subsystems: [
		{ id: "sub_execution", name: "Execution", systemId: "sys_core" },
		{ id: "sub_queue", name: "Queue", systemId: "sys_core" },
		{ id: "sub_storage", name: "Storage", systemId: "sys_data" },
	],
	files: [
		fileChange("file_scheduler", "src/execution/scheduler.ts", ["sub_execution"]),
		fileChange("file_worker", "src/execution/worker.ts", ["sub_execution"]),
		fileChange("file_database", "src/storage/database.ts", ["sub_storage"]),
		fileChange("file_retry", "src/shared/retry.ts", ["sub_queue", "sub_execution"]),
		fileChange("file_types", "src/shared/types.ts", ["sub_storage", "sub_execution"]),
		fileChange("file_notes", "notes.txt", []),
	],
	unchangedFiles: [],
	edges: [edge("edge_scheduler_database", "file_scheduler", "file_database")],
	coverage: [],
	evidenceIds: [],
};
