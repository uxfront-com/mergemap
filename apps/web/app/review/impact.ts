import type { Evidence } from "@mergemap/contracts";
import { aggregateEdges, changedEdges } from "@mergemap/graph";
import type { Endpoint, FileOwnership } from "@mergemap/graph";

import type { BehaviorDocument } from "./behavior";
import { unanalyzed } from "./coverage";
import { connectionText, reviewNames } from "./map-text";
import { ownershipOf } from "./navigator";
import type { Review } from "./provider";
import type { Area } from "./selection";

/** What Overview describes: a system, a subsystem or a file. */
export type Place = Pick<Area, "id" | "name"> & { kind: Endpoint["kind"] };

/** What one place uses, or what uses it, with each connection between two files as a sentence. */
export interface Dependency {
	direction: "uses" | "used-by";
	other: Place;
	connections: Array<{ id: string; sentence: string }>;
}

/** What a place holds and what it's connected to. */
export interface Impact {
	/** The subsystems of a system. */
	subsystems: Array<Place>;
	/** The changed files in it, by their IDs in the manifest's order. */
	fileIds: Array<string>;
	findings: Array<Evidence>;
	/** The changed behavior of the place and of everything in it. */
	behavior: Array<BehaviorDocument>;
	dependencies: Array<Dependency>;
	/** How many connections start and end in it. */
	internal: number;
	/** How many connections lead from it to something that wasn't found. */
	unresolved: number;
}

type Owners = Pick<Review, "manifest" | "full">;

/** Who owns each file of the open comparison and of the whole pull request, changed or not. */
function ownersIn({ manifest, full }: Owners): Array<FileOwnership> {
	const files = [full, manifest].flatMap((from) => [...from.files, ...from.unchangedFiles]);
	const { systems, subsystems } = full;
	const byId = new Map(files.map((file) => [file.fileId, file]));
	return ownershipOf({ systems, subsystems, files: [...byId.values()] });
}

/** Whether a file is in a place. One with several owners at a level is in none of them, as on the map. */
function isIn({ kind, id }: Pick<Place, "kind" | "id">, file: FileOwnership): boolean {
	if (kind === "file") {
		return file.fileId === id;
	}
	const owners = kind === "system" ? file.systemIds : file.subsystemIds;
	return owners.length === 1 && owners[0] === id;
}

/**
 * The files that no single subsystem owns, which no list of one holds: the changed ones, then the
 * others whose behavior changed.
 */
export function sharedFiles(review: Owners & Pick<Review, "behaviorChanges">): Array<string> {
	const single = new Set(
		ownersIn(review).flatMap(({ fileId, state }) => (state === "single" ? [fileId] : [])),
	);
	const described = new Set(
		review.behaviorChanges.flatMap(({ entity }) => (entity.kind === "file" ? [entity.id] : [])),
	);
	const { files, unchangedFiles } = review.manifest;
	return [...files, ...unchangedFiles.filter(({ fileId }) => described.has(fileId))].flatMap(
		({ fileId }) => (single.has(fileId) ? [] : [fileId]),
	);
}

/** The findings on any of some files, each once however many of its places are there. */
export const findingsOn = (
	{ evidence }: Pick<Review, "evidence">,
	fileIds: ReadonlySet<string>,
): Array<Evidence> =>
	evidence.filter(({ anchors }) => anchors.some(({ fileId }) => fileIds.has(fileId)));

/** Every file in a place, changed by the open comparison or not. */
export const filesIn = (review: Owners, place: Pick<Place, "kind" | "id">): Set<string> =>
	new Set(ownersIn(review).flatMap((file) => (isIn(place, file) ? [file.fileId] : [])));

/** The place that an end of a connection is, by its name. */
function placeOf({ kind, id }: Endpoint, { full }: Owners, names: Map<string, string>): Place {
	const areas = { system: full.systems, subsystem: full.subsystems, file: [] }[kind];
	const name = kind === "file" ? names.get(id) : areas.find((area) => area.id === id)?.name;
	return { kind, id, name: name ?? id };
}

/** What a place holds: its files and its connections, its findings and its changed behavior. */
export function impactOf(review: Review, place: Place): Impact {
	const { manifest, full, behaviorChanges } = review;
	const names = reviewNames(review);
	const nameOf = (fileId: string): string => names.get(fileId) ?? fileId;
	const held = filesIn(review, place);
	const subsystems = full.subsystems
		.filter(({ systemId }) => place.kind === "system" && systemId === place.id)
		.map(({ id, name }): Place => ({ kind: "subsystem", id, name }));

	const inside = [
		{ kind: place.kind, id: place.id, name: place.name },
		...subsystems,
		...(place.kind === "file"
			? []
			: [...held].map((id): Place => ({ kind: "file", id, name: nameOf(id) }))),
	];
	const behavior = inside.flatMap((entity) => {
		const sections = behaviorChanges.filter(
			(change) => change.entity.kind === entity.kind && change.entity.id === entity.id,
		);
		const isNew = sections.every(({ baseText }) => baseText === null);
		return sections.length === 0 ? [] : [{ ...entity, isNew, sections }];
	});

	const isHere = ({ kind, id }: Endpoint): boolean => kind === place.kind && id === place.id;
	const { edges, unresolved } = aggregateEdges(
		changedEdges(manifest),
		{ files: ownersIn(review) },
		place.kind,
	);
	const dependencies = new Map<string, Dependency>();
	let internal = 0;
	for (const edge of edges) {
		const [isSource, isTarget] = [isHere(edge.source), isHere(edge.target)];
		if (isSource && isTarget) {
			internal += edge.pairs.length;
		} else if (isSource || isTarget) {
			const direction = isSource ? "uses" : "used-by";
			const other = placeOf(isSource ? edge.target : edge.source, review, names);
			const key = `${direction} ${other.kind} ${other.id}`;
			const known = dependencies.get(key) ?? { direction, other, connections: [] };
			known.connections.push(
				...edge.pairs.map(({ edgeId, sourceFileId, targetFileId }) => ({
					id: edgeId,
					sentence: connectionText(edge, nameOf(sourceFileId), nameOf(targetFileId)),
				})),
			);
			dependencies.set(key, known);
		}
	}

	return {
		subsystems,
		fileIds: manifest.files.flatMap(({ fileId }) => (held.has(fileId) ? [fileId] : [])),
		findings: findingsOn(review, held),
		behavior,
		dependencies: [...dependencies.values()].sort((a, b) =>
			a.direction === b.direction
				? a.other.name.localeCompare(b.other.name, "en")
				: a.direction === "uses"
					? -1
					: 1,
		),
		internal,
		unresolved: unresolved.filter(({ sourceFileId }) => held.has(sourceFileId)).length,
	};
}

/** The counts Overview starts with. */
export function countsOf({ manifest, evidence }: Pick<Review, "manifest" | "evidence">) {
	const { systems, subsystems, files } = manifest;
	const missing = unanalyzed(manifest);
	const touched = new Set(files.flatMap(({ ownerIds }) => ownerIds));
	return {
		systems: systems.length,
		subsystems: subsystems.length,
		touched: subsystems.filter(({ id }) => touched.has(id)).length,
		files: files.length,
		findings: evidence.length,
		unresolved: files.filter(
			({ coverage, fileId }) => coverage === "partial" || missing.has(fileId),
		).length,
	};
}
