import type { FileChange, UnchangedFile } from "@mergemap/contracts";
import type { ReviewEdge } from "@mergemap/graph";

import type { DrawContext, TerrainPalette } from "./draw";
import type { TerrainInput, TerrainLayout } from "./layout";
import type { WorldPoint } from "./types";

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

/** A file the review leaves as it is. */
export const unchangedFile = (fileId: string, ownerIds: Array<string>): UnchangedFile => ({
	fileId,
	path: `src/${fileId}.ts`,
	blob: objectId("4"),
	ownerIds,
});

/** A resolved import from one file to another that the change kept, named after both. */
export const edge = (
	sourceFileId: string,
	targetFileId: string,
	fields: Partial<ReviewEdge> = {},
): ReviewEdge => ({
	id: `${sourceFileId}>${targetFileId}`,
	kind: "imports",
	sourceFileId,
	target: { kind: "file", fileId: targetFileId },
	status: "resolved",
	producer: { id: "typescript", version: "0.1.0" },
	anchors: [],
	change: "kept",
	...fields,
});

/**
 * One system for each entry, named `a`, `b` and so on, with subsystems `a0`, `a1`, each holding
 * the number of changed files the entry gives it: `a0-00`, `a0-01`.
 */
export function reviewOf(...systems: Array<Array<number>>): TerrainInput {
	const named = systems.map((counts, index) => ({
		id: String.fromCodePoint("a".charCodeAt(0) + index),
		counts,
	}));
	const subsystems = named.flatMap(({ id, counts }) =>
		counts.map((count, index) => ({ id: `${id}${index}`, systemId: id, count })),
	);
	return {
		systems: named.map(({ id }) => ({ id, name: `System ${id}` })),
		subsystems: subsystems.map(({ id, systemId }) => ({ id, name: `Subsystem ${id}`, systemId })),
		files: subsystems.flatMap(({ id, count }) =>
			Array.from({ length: count }, (_, index) => {
				const fileId = `${id}-${String(index).padStart(2, "0")}`;
				return fileChange(fileId, `src/${fileId}.ts`, [id]);
			}),
		),
		unchangedFiles: [],
		edges: [],
	};
}

/** The items from the last to the first, starting a third of the way in. */
function reordered<Item>(items: Array<Item>): Array<Item> {
	const reversed = [...items].reverse();
	const start = Math.floor(items.length / 3);
	return [...reversed.slice(start), ...reversed.slice(0, start)];
}

/** The same review, with every array in another order. */
export const inAnotherOrder = (input: TerrainInput): TerrainInput => ({
	...input,
	systems: reordered(input.systems),
	subsystems: reordered(input.subsystems),
	files: reordered(input.files).map((file) => ({ ...file, ownerIds: reordered(file.ownerIds) })),
	unchangedFiles: reordered(input.unchangedFiles).map((file) => ({
		...file,
		ownerIds: reordered(file.ownerIds),
	})),
	edges: reordered(input.edges),
});

/** Where the terrain is higher than at each of the eight nodes around. */
export function localMaxima({ field }: TerrainLayout): Array<WorldPoint> {
	const { columns, rows, heights } = field;
	const maxima: Array<WorldPoint> = [];
	for (let z = 1; z < rows - 1; z += 1) {
		for (let x = 1; x < columns - 1; x += 1) {
			const y = heights[z * columns + x] ?? 0;
			if (y === 0) {
				continue;
			}
			const around = [-1, 0, 1].flatMap((dz) =>
				[-1, 0, 1].flatMap((dx) =>
					dx === 0 && dz === 0 ? [] : [heights[(z + dz) * columns + x + dx] ?? 0],
				),
			);
			if (around.every((height) => height < y)) {
				maxima.push({ x, y, z });
			}
		}
	}
	return maxima;
}

/**
 * Whether a point is strictly inside a convex outline, whichever way round it goes. Nothing is
 * inside an outline with no area.
 */
export function isInside(
	outline: Array<{ x: number; y: number }>,
	{ x, y }: { x: number; y: number },
): boolean {
	const sides = outline.map((from, index) => {
		const to = outline[(index + 1) % outline.length] ?? from;
		return (to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x);
	});
	return outline.length > 2 && (sides.every((side) => side > 0) || sides.every((side) => side < 0));
}

/** A border's x and z pairs as an outline on the ground. */
export const outlineOf = (border: Float32Array): Array<{ x: number; y: number }> =>
	Array.from({ length: border.length / 2 }, (_, index) => ({
		x: border[index * 2] ?? 0,
		y: border[index * 2 + 1] ?? 0,
	}));

/** Each color under a made-up name, so a color from anywhere else stands out. */
export const palette: TerrainPalette = {
	background: "the background",
	fill: "the fill",
	contour: "the contour",
	contourMajor: "the major contour",
	border: "the border",
	borderActive: "the active border",
	point: "the point",
	pointActive: "the active point",
	edge: "the edge",
	edgeActive: "the active edge",
	edgeAdded: "the added edge",
	edgeRemoved: "the removed edge",
	edgeEvidence: "the edge with changed evidence",
};

export interface Call {
	name: string;
	args: Array<number>;
	/** The color a stroke or a fill used. */
	color?: string;
	/** How opaque it was. */
	alpha?: number;
	/** How wide a stroke's line was. */
	lineWidth?: number;
	/** A stroke's dashes, empty for a solid line. */
	dash?: Array<number>;
}

interface Recorder {
	context: DrawContext;
	calls: Array<Call>;
}

/** A context that writes down each call and draws nothing. */
export function recorder(): Recorder {
	const calls: Array<Call> = [];
	// Left over from another drawing, like the settings below.
	let dash = [99];
	const record =
		(name: string) =>
		(...args: Array<unknown>): void => {
			calls.push({ name, args: args.filter((arg) => typeof arg === "number") });
		};
	const paint = (name: string, color: DrawContext["fillStyle"], ...args: Array<number>): void => {
		const { globalAlpha: alpha, lineWidth } = context;
		calls.push({ name, args, color: String(color), alpha, lineWidth, dash });
	};
	const context: DrawContext = {
		fillStyle: "unset",
		strokeStyle: "unset",
		// Left over from another drawing, so a setting that this one forgets shows.
		globalAlpha: 0.5,
		lineWidth: 99,
		arc: record("arc"),
		beginPath: record("beginPath"),
		bezierCurveTo: record("bezierCurveTo"),
		closePath: record("closePath"),
		lineTo: record("lineTo"),
		moveTo: record("moveTo"),
		restore: record("restore"),
		save: record("save"),
		setLineDash: (segments) => {
			dash = [...segments];
			calls.push({ name: "setLineDash", args: dash });
		},
		setTransform: record("setTransform"),
		fill: () => paint("fill", context.fillStyle),
		fillRect: (...args) => paint("fillRect", context.fillStyle, ...args),
		stroke: () => paint("stroke", context.strokeStyle),
	};
	return { context, calls };
}
