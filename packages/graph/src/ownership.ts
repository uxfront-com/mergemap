import type { FileChange, Subsystem, System } from "@mergemap/contracts";

import { byCodePoint } from "./order";

/** A file and the subsystems that own it. A changed and an unchanged file both fit. */
export type OwnedFile = Pick<FileChange, "fileId" | "ownerIds">;

/** A snapshot's systems, its subsystems and the files they own. */
export interface Topology {
	systems: Array<System>;
	subsystems: Array<Subsystem>;
	files: Array<OwnedFile>;
}

/** Who owns one file: its subsystems, and the systems those are in. */
export interface FileOwnership {
	fileId: string;
	subsystemIds: Array<string>;
	systemIds: Array<string>;
	/** How many subsystems own the file. */
	state: "single" | "several" | "none";
}

/** Who owns each file, and how many files each owner has. */
export interface Ownership {
	files: Array<FileOwnership>;
	totals: {
		files: number;
		single: number;
		several: number;
		none: number;
		/** A file counts under each of its owners, so these can sum past `files`. */
		bySubsystem: Record<string, number>;
		bySystem: Record<string, number>;
	};
}

/** A topology that names a subsystem or a system it doesn't define. */
export class InconsistentTopologyError extends Error {
	override readonly name = "InconsistentTopologyError";

	/** @param ids Every ID the topology names and doesn't define. */
	constructor(readonly ids: Array<string>) {
		super(`The topology names ${ids.join(", ")}, and defines no subsystem or system with that ID.`);
	}
}

const distinct = (ids: Array<string>): Array<string> => [...new Set(ids)].sort(byCodePoint);

/**
 * Resolves each file's `ownerIds` to its subsystems and their systems. Every file given is in
 * the result, whether one subsystem owns it, several do or none does.
 *
 * @throws InconsistentTopologyError when an `ownerIds` entry is no subsystem, or a subsystem's
 * `systemId` is no system.
 */
export function resolveOwnership(topology: Topology): Ownership {
	const bySystem = new Map(topology.systems.map((system) => [system.id, 0]));
	const systemOf = new Map(topology.subsystems.map(({ id, systemId }) => [id, systemId]));
	const bySubsystem = new Map(topology.subsystems.map((subsystem) => [subsystem.id, 0]));
	const unknown = [
		...topology.subsystems.map((subsystem) => subsystem.systemId).filter((id) => !bySystem.has(id)),
		...topology.files.flatMap((file) => file.ownerIds).filter((id) => !systemOf.has(id)),
	];
	if (unknown.length > 0) {
		throw new InconsistentTopologyError(distinct(unknown));
	}

	const states = { single: 0, several: 0, none: 0 };
	const files = topology.files.map((file): FileOwnership => {
		const subsystemIds = distinct(file.ownerIds);
		const systemIds = distinct(subsystemIds.map((id) => systemOf.get(id) ?? ""));
		const state =
			subsystemIds.length === 0 ? "none" : subsystemIds.length === 1 ? "single" : "several";
		states[state] += 1;
		for (const id of subsystemIds) {
			bySubsystem.set(id, (bySubsystem.get(id) ?? 0) + 1);
		}
		for (const id of systemIds) {
			bySystem.set(id, (bySystem.get(id) ?? 0) + 1);
		}
		return { fileId: file.fileId, subsystemIds, systemIds, state };
	});

	return {
		files,
		totals: {
			files: files.length,
			...states,
			bySubsystem: Object.fromEntries(bySubsystem),
			bySystem: Object.fromEntries(bySystem),
		},
	};
}
