import { readSnapshotManifest } from "@mergemap/contracts";
import type { SnapshotManifest } from "@mergemap/contracts";

import type { DatabaseFile } from "./database";
import { readRecord } from "./record";

/** The cached snapshots of one workspace. */
export interface SnapshotStore {
	/**
	 * Saves a snapshot over the one with the same ID, if there is one. All of it lands, or none.
	 *
	 * @param patches The text of each file that has one. It is read while the snapshot is written.
	 */
	save(
		manifest: SnapshotManifest,
		patches: Iterable<{ fileId: string; text: string }>,
	): Promise<void>;
	/** A snapshot's manifest, without its patches, or nothing when it isn't cached. */
	manifest(snapshotId: string): Promise<SnapshotManifest | undefined>;
	/** The manifest saved last for a comparison. */
	latest(comparisonId: string): Promise<SnapshotManifest | undefined>;
	/** The text saved for a file, or nothing. The manifest's `patch` says why a file has none. */
	patch(snapshotId: string, fileId: string): Promise<string | undefined>;
	/** Removes every snapshot and patch, and their text from the disk. */
	clear(): Promise<void>;
}

/** The snapshots kept in an open `index.sqlite`. */
export function snapshotStore(file: DatabaseFile): SnapshotStore {
	/** The manifest a query finds, checked. */
	const find = async (query: string, id: string): Promise<SnapshotManifest | undefined> => {
		const row = await file.run((database) => database.prepare(query).get(id));
		return (
			row &&
			readRecord(`The snapshot ${row.snapshot_id} in ${file.path}`, () =>
				readSnapshotManifest(JSON.parse(String(row.manifest))),
			)
		);
	};
	return {
		async save(manifest, patches) {
			const { snapshotId, comparison } = manifest;
			readRecord(`The snapshot ${snapshotId}`, () => readSnapshotManifest(manifest));
			await file.transaction((database) => {
				database.prepare("DELETE FROM patches WHERE snapshot_id = ?").run(snapshotId);
				database.prepare("DELETE FROM snapshots WHERE snapshot_id = ?").run(snapshotId);
				database
					.prepare("INSERT INTO snapshots (snapshot_id, comparison_id, manifest) VALUES (?, ?, ?)")
					.run(snapshotId, comparison.id, JSON.stringify(manifest));
				const insert = database.prepare(
					"INSERT INTO patches (snapshot_id, file_id, text) VALUES (?, ?, ?)",
				);
				for (const { fileId, text } of patches) {
					insert.run(snapshotId, fileId, text);
				}
			});
		},
		manifest: (snapshotId) =>
			find("SELECT snapshot_id, manifest FROM snapshots WHERE snapshot_id = ?", snapshotId),
		latest: (comparisonId) =>
			find(
				"SELECT snapshot_id, manifest FROM snapshots WHERE comparison_id = ? ORDER BY sequence DESC LIMIT 1",
				comparisonId,
			),
		async patch(snapshotId, fileId) {
			const row = await file.run((database) =>
				database
					.prepare("SELECT text FROM patches WHERE snapshot_id = ? AND file_id = ?")
					.get(snapshotId, fileId),
			);
			return row && String(row.text);
		},
		async clear() {
			await file.transaction((database) => {
				database.exec("DELETE FROM patches; DELETE FROM snapshots;");
			});
			await file.scrub();
		},
	};
}
