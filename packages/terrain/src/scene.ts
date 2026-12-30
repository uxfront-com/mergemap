import type { DependencyEdge } from "@mergemap/contracts";
import { aggregateEdges } from "@mergemap/graph";
import type { AggregateEdge, Endpoint, FileOwnership, Level } from "@mergemap/graph";

import type { Region, TerrainFile, TerrainLayout } from "./layout";
import type { WorldPoint } from "./types";

/**
 * One thing a reviewer can point at. At every level, each changed file is in exactly one point's
 * `fileIds`.
 */
export interface TerrainPoint {
	kind: "system" | "subsystem" | "file" | "group";
	/** The system's, the subsystem's or the file's ID. A group has its subsystem's. */
	id: string;
	position: WorldPoint;
	/** The subsystem that alone owns it, for a file and a group. */
	subsystemId?: string;
	/** The changed files it stands for. An empty system or subsystem has none. */
	fileIds: Array<string>;
}

/** A cubic Bézier in the terrain's space: where it starts, two control points, where it ends. */
export type EdgeCurve = [WorldPoint, WorldPoint, WorldPoint, WorldPoint];

/** A connection to draw. */
export interface TerrainEdge extends AggregateEdge {
	curve: EdgeCurve;
}

/** Every edge given, by whether the map can draw it. */
export interface TerrainEdges {
	edges: Array<TerrainEdge>;
	/** Those that start and end at one point. */
	internal: Array<AggregateEdge>;
	/** Those with an end that has no place: a file the review doesn't have, or an unchanged one
	 * with no single owner. */
	unplaced: Array<AggregateEdge>;
	/** Those whose target no file is. */
	unresolved: Array<DependencyEdge>;
}

/** How far a curve rises above its ends and bows to its side, for each unit between them. */
const CURVE_LIFT = 0.3;
const CURVE_BOW = 0.1;

const regionKey = ({ kind, id }: Pick<Region, "kind" | "id">): string => `${kind} ${id}`;

/** What owns a file at a level: its one owner there, if it has one. */
function ownerAt(file: FileOwnership, level: "system" | "subsystem"): string | undefined {
	const owners = level === "system" ? file.systemIds : file.subsystemIds;
	return owners.length === 1 ? owners[0] : undefined;
}

/** The region of a system or a subsystem, or nothing for an ID the layout doesn't have. */
export const regionOf = (layout: TerrainLayout, areaId: string): Region | undefined =>
	layout.regions.find(({ id }) => id === areaId);

/** Every file that a system or a subsystem alone owns, changed or not. */
export function filesInArea(layout: TerrainLayout, areaId: string): Set<string> {
	const region = regionOf(layout, areaId);
	return new Set(
		region === undefined
			? []
			: [...layout.files, ...layout.unchangedFiles].flatMap((file) =>
					ownerAt(file, region.kind) === areaId ? [file.fileId] : [],
				),
	);
}

/** A file on its own, with the subsystem that alone owns it. */
function pointOf(file: TerrainFile): TerrainPoint {
	const { fileId: id, position } = file;
	const point: TerrainPoint = { kind: "file", id, position, fileIds: [id] };
	const subsystemId = ownerAt(file, "subsystem");
	if (subsystemId !== undefined) {
		point.subsystemId = subsystemId;
	}
	return point;
}

/** What a reviewer sees at a level. The selected file leaves its group. */
export function pointsAt(
	layout: TerrainLayout,
	level: Level,
	selectedFileId?: string,
): Array<TerrainPoint> {
	if (level === "file") {
		const grouped = new Set(layout.groups.flatMap((group) => group.fileIds));
		const single = layout.files.filter(
			({ fileId }) => fileId === selectedFileId || !grouped.has(fileId),
		);
		return [
			...layout.groups.map(({ subsystemId, fileIds, position }): TerrainPoint => ({
				kind: "group",
				id: subsystemId,
				position,
				subsystemId,
				fileIds: fileIds.filter((fileId) => fileId !== selectedFileId),
			})),
			...single.map((file) => pointOf(file)),
		];
	}
	const points = new Map<string, TerrainPoint>(
		layout.regions
			.filter((region) => region.kind === level)
			.map(({ id, anchor }) => [id, { kind: level, id, position: anchor, fileIds: [] }]),
	);
	const alone: Array<TerrainPoint> = [];
	for (const file of layout.files) {
		const owner = points.get(ownerAt(file, level) ?? "");
		if (owner === undefined) {
			alone.push(pointOf(file));
		} else {
			owner.fileIds.push(file.fileId);
		}
	}
	return [...points.values(), ...alone];
}

/**
 * Finds where an edge's end stands. A changed file has its own place or its group's, and an
 * unchanged one has its owner's.
 */
function placesIn(
	layout: TerrainLayout,
	selectedFileId?: string,
): (end: Endpoint) => WorldPoint | undefined {
	const places = new Map(layout.regions.map((region) => [regionKey(region), region.anchor]));
	const files = new Map(layout.files.map((file) => [file.fileId, file.position]));
	for (const file of layout.unchangedFiles) {
		const place =
			places.get(regionKey({ kind: "subsystem", id: ownerAt(file, "subsystem") ?? "" })) ??
			places.get(regionKey({ kind: "system", id: ownerAt(file, "system") ?? "" }));
		if (place !== undefined) {
			files.set(file.fileId, place);
		}
	}
	for (const { fileIds, position } of layout.groups) {
		for (const fileId of fileIds) {
			if (fileId !== selectedFileId) {
				files.set(fileId, position);
			}
		}
	}
	return ({ kind, id }) => (kind === "file" ? files.get(id) : places.get(regionKey({ kind, id })));
}

/** An arc between two points. Its bow follows its direction, so A → B and B → A stay apart. */
function curveBetween(from: WorldPoint, to: WorldPoint): EdgeCurve {
	const x = to.x - from.x;
	const z = to.z - from.z;
	const lift = Math.hypot(x, z) * CURVE_LIFT;
	const control = (end: WorldPoint, part: number): WorldPoint => ({
		x: end.x + x * part - z * CURVE_BOW,
		y: end.y + lift,
		z: end.z + z * part + x * CURVE_BOW,
	});
	return [from, control(from, 0.25), control(to, -0.25), to];
}

/**
 * Groups a review's edges by what a level shows, and anchors each to the terrain. Every edge is
 * in the result, and no source or target changes.
 */
export function edgesAt(
	layout: TerrainLayout,
	edges: Array<DependencyEdge>,
	level: Level,
	selectedFileId?: string,
): TerrainEdges {
	const ownership = { files: [...layout.files, ...layout.unchangedFiles] };
	const { edges: groups, unresolved } = aggregateEdges(edges, ownership, level);
	const placeOf = placesIn(layout, selectedFileId);
	const result: TerrainEdges = { edges: [], internal: [], unplaced: [], unresolved };
	for (const group of groups) {
		const from = placeOf(group.source);
		const to = placeOf(group.target);
		if (from === undefined || to === undefined) {
			result.unplaced.push(group);
		} else if (from.x === to.x && from.z === to.z) {
			result.internal.push(group);
		} else {
			result.edges.push({ ...group, curve: curveBetween(from, to) });
		}
	}
	return result;
}

/** Where the camera looks to show a file at a level, or nothing for a file with no place. */
export function targetOf(
	layout: TerrainLayout,
	fileId: string,
	level: Level,
): WorldPoint | undefined {
	const changed = layout.files.find((file) => file.fileId === fileId);
	const file = changed ?? layout.unchangedFiles.find((other) => other.fileId === fileId);
	if (file === undefined) {
		return undefined;
	}
	const owner = level === "file" ? undefined : ownerAt(file, level);
	if (owner === undefined || level === "file") {
		return changed?.position ?? placesIn(layout)({ kind: "file", id: fileId });
	}
	return middleOf(layout, { kind: level, id: owner });
}

/** The middle of an area's peaks, or its anchor when it has no changed file. */
export function middleOf(
	layout: TerrainLayout,
	{ kind, id }: Pick<Region, "kind" | "id">,
): WorldPoint | undefined {
	const peaks = layout.regions
		.filter(
			(region) =>
				region.kind === "subsystem" &&
				region.state === "touched" &&
				(kind === "system" ? region.systemId : region.id) === id,
		)
		.map(({ anchor }) => anchor);
	if (peaks.length === 0) {
		return placesIn(layout)({ kind, id });
	}
	const middle = (axis: keyof WorldPoint): number =>
		peaks.reduce((sum, peak) => sum + peak[axis], 0) / peaks.length;
	return { x: middle("x"), y: middle("y"), z: middle("z") };
}
