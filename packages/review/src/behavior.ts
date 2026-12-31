import type { BehaviorChange, BehaviorEntity, SnapshotManifest } from "@mergemap/contracts";

/** A file of a snapshot, changed or not, with its owners. */
interface OwnedFile {
	fileId: string;
	ownerIds: Array<string>;
}

/**
 * What a file's behavior is read for: its systems, then its subsystems, then the file itself. An
 * owner the manifest doesn't define stands for its own system.
 */
export function behaviorEntitiesOf(
	{ subsystems }: Pick<SnapshotManifest, "subsystems">,
	{ fileId, ownerIds }: OwnedFile,
): Array<BehaviorEntity> {
	const systemIds = new Set(
		ownerIds.map((id) => subsystems.find((subsystem) => subsystem.id === id)?.systemId ?? id),
	);
	return [
		...[...systemIds].map((id) => ({ kind: "system" as const, id })),
		...ownerIds.map((id) => ({ kind: "subsystem" as const, id })),
		{ kind: "file", id: fileId },
	];
}

/** The changes of one owner or file, in their order. */
export const behaviorOf = (
	changes: Array<BehaviorChange>,
	{ kind, id }: BehaviorEntity,
): Array<BehaviorChange> =>
	changes.filter(({ entity }) => entity.kind === kind && entity.id === id);

/**
 * Every behavior change a reviewer of a file can read: those of its owners, and its own. The
 * `behaviorDigest` of these is the `contextDigest` of a mark on the file.
 */
export const behaviorAround = (
	source: {
		manifest: Pick<SnapshotManifest, "subsystems">;
		behaviorChanges: Array<BehaviorChange>;
	},
	file: OwnedFile,
): Array<BehaviorChange> =>
	behaviorEntitiesOf(source.manifest, file).flatMap((entity) =>
		behaviorOf(source.behaviorChanges, entity),
	);
