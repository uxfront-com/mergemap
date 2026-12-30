import type { FileChange, SnapshotManifest } from "@mergemap/contracts";
import { byCodePoint, resolveOwnership } from "@mergemap/graph";
import type { FileOwnership, Ownership } from "@mergemap/graph";

import { contoursOf, heightField, onTerrain } from "./field";
import type { Contour, HeightField, Rise } from "./field";
import type { GroundPoint, WorldPoint } from "./types";

/** The records a terrain is laid out from. */
export type TerrainInput = Pick<
	SnapshotManifest,
	"systems" | "subsystems" | "files" | "unchangedFiles" | "edges"
> & {
	/** How many lines changed in each file, by file ID. A missing count is 0. */
	changedLines?: Record<string, number>;
};

/** A system's or a subsystem's place on the ground. */
export interface Region {
	kind: "system" | "subsystem";
	id: string;
	name: string;
	/** The system it is, or the one it's in. */
	systemId: string;
	/** `empty` when no changed file belongs to it alone, so it has no peak. */
	state: "touched" | "empty";
	/** A convex polygon on the ground, as x and z pairs. */
	border: Float32Array;
	/** Where its edges end and its label goes: its highest peak, or its center when it's empty. */
	anchor: WorldPoint;
	/** The terrain's highest point inside the border. */
	height: number;
}

/** A changed file, who owns it and where it stands. */
export interface TerrainFile extends FileOwnership {
	position: WorldPoint;
}

/** The files of a dense subsystem that share one bump. */
export interface TerrainGroup {
	subsystemId: string;
	fileIds: Array<string>;
	position: WorldPoint;
}

/**
 * Where everything in a review stands. It's plain data that no camera, level or selection
 * changes, so keep it out of deep reactivity.
 */
export interface TerrainLayout {
	/** Goes up when the same review would be laid out differently. */
	version: number;
	/** The ground's size, from the origin, and the highest peak. */
	extent: { width: number; depth: number; height: number };
	/** Who owns the changed files, in numbers. */
	totals: Ownership["totals"];
	regions: Array<Region>;
	files: Array<TerrainFile>;
	groups: Array<TerrainGroup>;
	/** Who owns each unchanged file an edge can end at. It has no point of its own. */
	unchangedFiles: Array<FileOwnership>;
	field: HeightField;
	contours: Array<Contour>;
}

const LAYOUT_VERSION = 1;

/** The narrowest a subsystem's slot gets, in world units. */
export const SUBSYSTEM_SIZE = 48;
/** From a system's cell to its subsystems' slots. */
const CELL_PADDING = 8;
/** From a cell to its system's border, and from a slot to its subsystem's. */
const SYSTEM_INSET = 4;
const SUBSYSTEM_INSET = 2;
/** Flat ground around the cells. The front holds the files with no region. */
const WORLD_MARGIN = 12;
const CORNER_RADIUS = 10;
const CORNER_STEPS = 12;

const LOWEST_PEAK = 10;
const HIGHEST_PEAK = 28;
const PEAK_RISE_PER_FILE = 2;
/** How far a peak's slope runs past its slot, so neighbors meet in a saddle. */
const PEAK_OVERLAP = 8;
/** A bump's height as a part of its peak's, and its reach as a part of its slot's half. */
const BUMP_HEIGHT = 0.2;
const BUMP_REACH = 1 / 8;

/** The most changed files a subsystem shows one by one. */
const MOST_SINGLE_FILES = 24;
/** The part of a slot's half that files spread over. */
const FILE_SPREAD = 0.85;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** The places left free around a summit, so the first file stands clear of it. */
const PLACES_AT_SUMMIT = 2;

interface Rectangle {
	x: number;
	z: number;
	width: number;
	depth: number;
}

interface Grid {
	columns: number;
	rows: number;
}

interface Slot {
	subsystemId: string;
	rectangle: Rectangle;
}

const byId = <Item extends { id: string }>(items: Array<Item>): Array<Item> =>
	[...items].sort((a, b) => byCodePoint(a.id, b.id));

const byFileId = <Item extends { fileId: string }>(items: Array<Item>): Array<Item> =>
	[...items].sort((a, b) => byCodePoint(a.fileId, b.fileId));

/** The columns and rows of the squarest grid with room for a number of things. */
function gridFor(count: number): Grid {
	const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
	return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

const centerOf = ({ x, z, width, depth }: Rectangle): GroundPoint => ({
	x: x + width / 2,
	z: z + depth / 2,
});

const inset = ({ x, z, width, depth }: Rectangle, by: number): Rectangle => ({
	x: x + by,
	z: z + by,
	width: width - 2 * by,
	depth: depth - 2 * by,
});

/** A rectangle with rounded corners, as x and z pairs. */
function borderOf({ x, z, width, depth }: Rectangle): Float32Array {
	const corners = [
		{ x: x + width - CORNER_RADIUS, z: z + depth - CORNER_RADIUS },
		{ x: x + CORNER_RADIUS, z: z + depth - CORNER_RADIUS },
		{ x: x + CORNER_RADIUS, z: z + CORNER_RADIUS },
		{ x: x + width - CORNER_RADIUS, z: z + CORNER_RADIUS },
	];
	return Float32Array.from(
		corners.flatMap((corner, quarter) =>
			Array.from({ length: CORNER_STEPS + 1 }, (_, step) => {
				const angle = ((quarter + step / CORNER_STEPS) * Math.PI) / 2;
				return [
					corner.x + CORNER_RADIUS * Math.cos(angle),
					corner.z + CORNER_RADIUS * Math.sin(angle),
				];
			}).flat(),
		),
	);
}

/** Splits a system's cell into a slot for each of its subsystems. A short last row fills up. */
function slotsIn(cell: Rectangle, subsystemIds: Array<string>): Array<Slot> {
	const { columns, rows } = gridFor(subsystemIds.length);
	const inner = inset(cell, CELL_PADDING);
	return subsystemIds.map((subsystemId, index) => {
		const row = Math.floor(index / columns);
		const inRow = Math.min(columns, subsystemIds.length - row * columns);
		const width = inner.width / inRow;
		const depth = inner.depth / rows;
		return {
			subsystemId,
			rectangle: {
				x: inner.x + (index % columns) * width,
				z: inner.z + row * depth,
				width,
				depth,
			},
		};
	});
}

/** The places of a sunflower's seeds: each one distinct, and spread evenly over the slot. */
function placeIn(slot: Rectangle, place: number, places: number): GroundPoint {
	const radius = FILE_SPREAD * Math.sqrt((place + PLACES_AT_SUMMIT) / (places + PLACES_AT_SUMMIT));
	const angle = place * GOLDEN_ANGLE;
	const center = centerOf(slot);
	return {
		x: center.x + (radius * Math.cos(angle) * slot.width) / 2,
		z: center.z + (radius * Math.sin(angle) * slot.depth) / 2,
	};
}

/** The node nearest a ground point. A top on a node is exactly as high as the field there. */
const nodeAt = ({ x, z }: GroundPoint): GroundPoint => ({
	x: Math.round(x),
	z: Math.round(z),
});

const pathOf = (file: FileChange | undefined): string => file?.newPath ?? file?.oldPath ?? "";

/** Orders files by how much they represent their subsystem, from the one at its summit. */
function summitOrder({
	files,
	edges,
	changedLines = {},
}: TerrainInput): (a: string, b: string) => number {
	const changed = new Map(files.map((file) => [file.fileId, file]));
	const neighbors = new Map(files.map((file) => [file.fileId, new Set<string>()]));
	for (const { sourceFileId, target, status } of edges) {
		if (target.kind !== "file" || status === "unresolved" || sourceFileId === target.fileId) {
			continue;
		}
		if (changed.has(sourceFileId) && changed.has(target.fileId)) {
			neighbors.get(sourceFileId)?.add(target.fileId);
			neighbors.get(target.fileId)?.add(sourceFileId);
		}
	}
	const lines = new Map(Object.entries(changedLines));
	return (a, b) =>
		(neighbors.get(b)?.size ?? 0) - (neighbors.get(a)?.size ?? 0) ||
		(lines.get(b) ?? 0) - (lines.get(a) ?? 0) ||
		byCodePoint(pathOf(changed.get(a)), pathOf(changed.get(b))) ||
		byCodePoint(a, b);
}

/** The largest of some counts, and at least 1. */
const most = (counts: Array<number>): number =>
	counts.reduce((largest, count) => Math.max(largest, count), 1);

/** The ground: a cell for each system and a slot for each subsystem, from the topology alone. */
function groundOf(systems: Array<string>, subsystemsOf: Map<string, Array<string>>) {
	const inner = systems.map((id) => gridFor(subsystemsOf.get(id)?.length ?? 0));
	const width = most(inner.map((grid) => grid.columns)) * SUBSYSTEM_SIZE + 2 * CELL_PADDING;
	const depth = most(inner.map((grid) => grid.rows)) * SUBSYSTEM_SIZE + 2 * CELL_PADDING;
	const { columns, rows } = gridFor(systems.length);
	const cells = systems.map((systemId, index) => {
		const rectangle: Rectangle = {
			x: WORLD_MARGIN + (index % columns) * width,
			z: WORLD_MARGIN + Math.floor(index / columns) * depth,
			width,
			depth,
		};
		return { systemId, rectangle, slots: slotsIn(rectangle, subsystemsOf.get(systemId) ?? []) };
	});
	return {
		width: columns * width + 2 * WORLD_MARGIN,
		depth: rows * depth + 2 * WORLD_MARGIN,
		cells,
	};
}

/** Where the files of one subsystem stand on the ground, and how the ground rises to them. */
interface Placement {
	peak: Rise;
	bumps: Array<Rise>;
	/** The ground point of every file, by its ID. */
	files: Map<string, GroundPoint>;
	group?: GroundPoint & { fileIds: Array<string> };
}

/**
 * Places a subsystem's files: the first by rank at the summit, and the others in the order given,
 * so a change of rank below the summit moves nothing.
 */
function placeFiles(
	slot: Rectangle,
	fileIds: Array<string>,
	bySummit: (a: string, b: string) => number,
): Placement | undefined {
	const [summit] = [...fileIds].sort(bySummit);
	if (summit === undefined) {
		return undefined;
	}
	const top = nodeAt(centerOf(slot));
	const height = Math.min(HIGHEST_PEAK, LOWEST_PEAK + PEAK_RISE_PER_FILE * (fileIds.length - 1));
	const bumpAt = (place: number): Rise => ({
		...nodeAt(placeIn(slot, place, MOST_SINGLE_FILES)),
		radiusX: (slot.width / 2) * BUMP_REACH,
		radiusZ: (slot.depth / 2) * BUMP_REACH,
		height: height * BUMP_HEIGHT,
	});
	const peak: Rise = {
		...top,
		radiusX: slot.width / 2 + PEAK_OVERLAP,
		radiusZ: slot.depth / 2 + PEAK_OVERLAP,
		height,
	};
	const others = fileIds.filter((id) => id !== summit);
	if (fileIds.length <= MOST_SINGLE_FILES) {
		const bumps = others.map((_, place) => bumpAt(place));
		const places = others.map((id, place) => [id, bumps[place] ?? top] as const);
		return { peak, bumps, files: new Map([[summit, top], ...places]) };
	}
	// The group's bump takes the first place, and its members the ones after it.
	const bump = bumpAt(0);
	const places = others.map((id, index) => [id, placeIn(slot, index + 1, fileIds.length)] as const);
	return {
		peak,
		bumps: [bump],
		files: new Map([[summit, top], ...places]),
		group: { fileIds: others, x: bump.x, z: bump.z },
	};
}

/** The highest node of the field inside a rectangle. */
function highestIn(field: HeightField, { x, z, width, depth }: Rectangle): number {
	let highest = 0;
	for (let row = Math.ceil(z); row <= z + depth; row += 1) {
		for (let column = Math.ceil(x); column <= x + width; column += 1) {
			highest = Math.max(highest, field.heights[row * field.columns + column] ?? 0);
		}
	}
	return highest;
}

/**
 * Lays a review out as a terrain. The result depends on the records alone, in any order: every
 * system and subsystem has a region, and every changed file has a position and its state.
 *
 * @throws InconsistentTopologyError when a record names an owner or a system no record defines.
 */
export function layoutTerrain(input: TerrainInput): TerrainLayout {
	const systems = byId(input.systems);
	const subsystems = byId(input.subsystems);
	const { files: changed, totals } = resolveOwnership({
		systems,
		subsystems,
		files: byFileId(input.files),
	});
	const { files: unchangedFiles } = resolveOwnership({
		systems,
		subsystems,
		files: byFileId(input.unchangedFiles),
	});

	const subsystemsOf = new Map(systems.map(({ id }) => [id, new Array<string>()]));
	for (const { id, systemId } of subsystems) {
		subsystemsOf.get(systemId)?.push(id);
	}
	const filesOf = new Map(subsystems.map(({ id }) => [id, new Array<string>()]));
	const homeless: Array<string> = [];
	for (const { fileId, state, subsystemIds } of changed) {
		const [owner = ""] = subsystemIds;
		(state === "single" ? filesOf.get(owner) : homeless)?.push(fileId);
	}

	const { width, depth, cells } = groundOf(
		systems.map(({ id }) => id),
		subsystemsOf,
	);
	const bySummit = summitOrder(input);
	const placements = new Map<string, Placement>();
	for (const { subsystemId, rectangle } of cells.flatMap((cell) => cell.slots)) {
		const placement = placeFiles(rectangle, filesOf.get(subsystemId) ?? [], bySummit);
		if (placement !== undefined) {
			placements.set(subsystemId, placement);
		}
	}
	const placed = [...placements.values()];
	const field = heightField(
		width,
		depth,
		placed.map(({ peak }) => peak),
		placed.flatMap(({ bumps }) => bumps),
	);

	const nameOf = new Map([...systems, ...subsystems].map(({ id, name }) => [id, name]));
	const regionOf = (
		region: Pick<Region, "kind" | "id" | "systemId">,
		border: Rectangle,
		peaks: Array<WorldPoint>,
	): Region => {
		const { x, z } = centerOf(border);
		const [first, ...others] = peaks;
		return {
			...region,
			name: nameOf.get(region.id) ?? "",
			state: first === undefined ? "empty" : "touched",
			border: borderOf(border),
			// The peaks come in the order of their IDs, so the first of the highest wins a tie.
			anchor:
				first === undefined
					? onTerrain(field, x, z)
					: others.reduce((highest, peak) => (peak.y > highest.y ? peak : highest), first),
			height: highestIn(field, border),
		};
	};
	const regions = cells.flatMap(({ systemId, rectangle, slots }) => {
		const children = slots.map((slot) => {
			const peak = placements.get(slot.subsystemId)?.peak;
			return regionOf(
				{ kind: "subsystem", id: slot.subsystemId, systemId },
				inset(slot.rectangle, SUBSYSTEM_INSET),
				peak === undefined ? [] : [onTerrain(field, peak.x, peak.z)],
			);
		});
		const peaks = children.filter(({ state }) => state === "touched").map(({ anchor }) => anchor);
		const system = regionOf(
			{ kind: "system", id: systemId, systemId },
			inset(rectangle, SYSTEM_INSET),
			peaks,
		);
		return [system, ...children];
	});

	const ground = new Map(placed.flatMap(({ files }) => [...files]));
	for (const [index, fileId] of homeless.entries()) {
		ground.set(fileId, {
			x: ((index + 1) * width) / (homeless.length + 1),
			z: depth - WORLD_MARGIN / 2,
		});
	}
	return {
		version: LAYOUT_VERSION,
		extent: { width, depth, height: highestIn(field, { x: 0, z: 0, width, depth }) },
		totals,
		regions,
		files: changed.map((file) => {
			const { x, z } = ground.get(file.fileId) ?? { x: 0, z: 0 };
			return { ...file, position: onTerrain(field, x, z) };
		}),
		groups: [...placements].flatMap(([subsystemId, { group }]) =>
			group === undefined
				? []
				: [{ subsystemId, fileIds: group.fileIds, position: onTerrain(field, group.x, group.z) }],
		),
		unchangedFiles,
		field,
		contours: contoursOf(field),
	};
}
