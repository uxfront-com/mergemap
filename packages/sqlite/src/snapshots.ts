import { readSnapshotManifest } from "@mergemap/contracts";
import type {
	BehaviorChange,
	Evidence,
	Pattern,
	PatternSearch,
	SnapshotManifest,
} from "@mergemap/contracts";

import type { DatabaseFile } from "./database";
import { StoreError } from "./error";
import { readDocument, readRecord } from "./record";

/** Every outcome of the contract, to check a saved one against. */
const patternSearches = Object.keys({
	complete: true,
	"too-large": true,
	"out-of-time": true,
	failed: true,
} satisfies Record<PatternSearch, true>) as Array<PatternSearch>;

/** The groups of files with the same edit, and how the search for them ended. */
export interface SavedGroups {
	search: PatternSearch;
	patterns: Array<Pattern>;
}

/** What the column of the groups holds, none of it checked yet. */
interface GroupsColumn {
	search?: unknown;
	patterns?: unknown;
}

/** The cached snapshots of one workspace. */
export interface SnapshotStore {
	/**
	 * Saves a snapshot over the one with the same ID, if there is one. All of it lands, or none.
	 *
	 * @param patches The text of each file that has one. It is read while the snapshot is written.
	 * @param behaviorChanges What its descriptions say in each revision. None when it's left out.
	 * @param evidence The records its manifest names. None when it's left out.
	 * @param groups The edits that repeat in it. Left out, the snapshot doesn't say.
	 */
	save(
		manifest: SnapshotManifest,
		patches: Iterable<{ fileId: string; text: string }>,
		behaviorChanges?: Array<BehaviorChange>,
		evidence?: Array<Evidence>,
		groups?: SavedGroups,
	): Promise<void>;
	/** A snapshot's manifest, without its patches, or nothing when it isn't cached. */
	manifest(snapshotId: string): Promise<SnapshotManifest | undefined>;
	/** The manifest saved last for a comparison. */
	latest(comparisonId: string): Promise<SnapshotManifest | undefined>;
	/** The text saved for a file, or nothing. The manifest's `patch` says why a file has none. */
	patch(snapshotId: string, fileId: string): Promise<string | undefined>;
	/** The behavior changes saved with a snapshot, in their order, or nothing when it isn't cached. */
	behaviorChanges(snapshotId: string): Promise<Array<BehaviorChange> | undefined>;
	/** The evidence saved with a snapshot, in its order, or nothing when it isn't cached. */
	evidence(snapshotId: string): Promise<Array<Evidence> | undefined>;
	/** The groups saved with a snapshot, or nothing when it isn't cached or doesn't say. */
	groups(snapshotId: string): Promise<SavedGroups | undefined>;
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
		async save(manifest, patches, behaviorChanges = [], evidence = [], groups) {
			const { snapshotId, comparison } = manifest;
			readRecord(`The snapshot ${snapshotId}`, () => readSnapshotManifest(manifest));
			for (const change of behaviorChanges) {
				readRecord(`The behavior change ${change.id}`, () =>
					readDocument("behavior-change", change),
				);
			}
			for (const record of evidence) {
				readRecord(`The evidence ${record.id}`, () => readDocument("evidence", record));
			}
			for (const pattern of groups?.patterns ?? []) {
				readRecord(`The group ${pattern.id}`, () => readDocument("pattern", pattern));
			}
			await file.transaction((database) => {
				database.prepare("DELETE FROM patches WHERE snapshot_id = ?").run(snapshotId);
				database.prepare("DELETE FROM snapshots WHERE snapshot_id = ?").run(snapshotId);
				database
					.prepare(
						"INSERT INTO snapshots (snapshot_id, comparison_id, manifest, behavior, evidence, groups) VALUES (?, ?, ?, ?, ?, ?)",
					)
					.run(
						snapshotId,
						comparison.id,
						JSON.stringify(manifest),
						JSON.stringify(behaviorChanges),
						JSON.stringify(evidence),
						groups === undefined ? null : JSON.stringify(groups),
					);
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
		async behaviorChanges(snapshotId) {
			const row = await file.run((database) =>
				database.prepare("SELECT behavior FROM snapshots WHERE snapshot_id = ?").get(snapshotId),
			);
			return (
				row &&
				readRecord(`The behavior changes of ${snapshotId} in ${file.path}`, () => {
					const saved: Array<unknown> = JSON.parse(String(row.behavior));
					return saved.map((change) => readDocument("behavior-change", change));
				})
			);
		},
		async evidence(snapshotId) {
			const row = await file.run((database) =>
				database.prepare("SELECT evidence FROM snapshots WHERE snapshot_id = ?").get(snapshotId),
			);
			return (
				row &&
				readRecord(`The evidence of ${snapshotId} in ${file.path}`, () => {
					const saved: Array<unknown> = JSON.parse(String(row.evidence));
					return saved.map((record) => readDocument("evidence", record));
				})
			);
		},
		async groups(snapshotId) {
			const row = await file.run((database) =>
				database.prepare("SELECT groups FROM snapshots WHERE snapshot_id = ?").get(snapshotId),
			);
			if (row === undefined || row.groups === null) {
				return undefined;
			}
			const name = `The groups of ${snapshotId} in ${file.path}`;
			return readRecord(name, () => {
				const saved: GroupsColumn | null = JSON.parse(String(row.groups));
				const search = patternSearches.find((known) => known === saved?.search);
				if (search === undefined || !Array.isArray(saved?.patterns)) {
					throw new StoreError("invalid-record", `${name} can't be used.`);
				}
				return {
					search,
					patterns: saved.patterns.map((pattern) => readDocument("pattern", pattern)),
				};
			});
		},
		async clear() {
			await file.transaction((database) => {
				database.exec("DELETE FROM patches; DELETE FROM snapshots;");
			});
			await file.scrub();
		},
	};
}
