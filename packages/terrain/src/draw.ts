import type { EdgeChange, Level } from "@mergemap/graph";

import { projectionOf } from "./camera";
import type { Projection, ScreenPoint, View, Viewport } from "./camera";
import type { ContourRing } from "./field";
import type { TerrainLayout } from "./layout";
import { filesInArea, pointsAt } from "./scene";
import type { TerrainEdges, TerrainPoint } from "./scene";
import type { WorldPoint } from "./types";

/** What the drawing calls on a Canvas 2D context, on a page or off it. */
export type DrawContext = Pick<
	OffscreenCanvasRenderingContext2D,
	| "arc"
	| "beginPath"
	| "bezierCurveTo"
	| "closePath"
	| "fill"
	| "fillRect"
	| "fillStyle"
	| "globalAlpha"
	| "lineTo"
	| "lineWidth"
	| "moveTo"
	| "restore"
	| "save"
	| "setLineDash"
	| "setTransform"
	| "stroke"
	| "strokeStyle"
>;

/** The colors of a drawing, each one resolved to a value that a canvas takes. */
export interface TerrainPalette {
	background: string;
	/** The ground inside a region. */
	fill: string;
	contour: string;
	contourMajor: string;
	border: string;
	/** The regions of the selected file, or the selected area. */
	borderActive: string;
	point: string;
	/** The selected file or area, or what the file is part of at the level drawn. */
	pointActive: string;
	edge: string;
	/** The edges of the selected file, or of any file in the selected area. */
	edgeActive: string;
	/** What the change did to an edge, selected or not. */
	edgeAdded: string;
	edgeRemoved: string;
	edgeEvidence: string;
}

/** Everything one drawing shows. */
export interface Scene {
	layout: TerrainLayout;
	view: View;
	viewport: Viewport;
	level: Level;
	/** What `edgesAt` gives for the same level and selected file. */
	edges: TerrainEdges;
	palette: TerrainPalette;
	selectedFileId?: string;
	/** A system or a subsystem, which is then drawn selected in place of the file. */
	selectedAreaId?: string;
	/** The files the map hides, whose edges are not in `edges`. */
	hiddenFileIds?: ReadonlySet<string>;
}

/** Line widths and radii, in CSS pixels. */
const CONTOUR_WIDTH = 0.75;
const BORDER_WIDTH = { system: 1.25, subsystem: 0.75 };
const EDGE_WIDTH = 1.25;
const ACTIVE_WIDTH = 2;
const POINT_RADIUS = 3;
const GROUP_RADIUS = 6;
/** The dashes of an edge that isn't confirmed. Shorter ones take much longer to draw. */
export const EDGE_DASH = [6, 5];
/** An arrow's length. On a short edge it's a part of the distance between the ends. */
const ARROW_LENGTH = 8;
const SHORTEST_ARROW = 4;
const ARROW_PART = 0.4;
/** Half an arrow's width, for each pixel of its length. */
const ARROW_HALF_WIDTH = 0.45;
/** The distance under which two points are at one place on screen. */
const SAME_PLACE = 0.01;
/** From a mark's middle to its ends, the free ground around it, and its lines. */
const MARK_SIZE = 4;
const MARK_ROOM = 2.5;
const MARK_WIDTH = 1.75;

/** What stands at the middle of an edge the change is known to have touched. */
export interface EdgeMark {
	change: EdgeChange;
	color: "edgeAdded" | "edgeRemoved" | "edgeEvidence";
	/** Lines through points around its middle, each at most 1 from it. */
	lines: Array<Array<[x: number, y: number]>>;
}

/** A plus, a cross and a diamond, so the shape says it without the color. The last is on top. */
export const edgeMarks: Array<EdgeMark> = [
	{
		change: "evidence-changed",
		color: "edgeEvidence",
		lines: [
			[
				[0, -1],
				[1, 0],
				[0, 1],
				[-1, 0],
				[0, -1],
				[1, 0],
			],
		],
	},
	{
		change: "removed",
		color: "edgeRemoved",
		lines: [
			[
				[-0.8, -0.8],
				[0.8, 0.8],
			],
			[
				[-0.8, 0.8],
				[0.8, -0.8],
			],
		],
	},
	{
		change: "added",
		color: "edgeAdded",
		lines: [
			[
				[-1, 0],
				[1, 0],
			],
			[
				[0, -1],
				[0, 1],
			],
		],
	},
];
/** The ground a mark stands on, an octagon. */
const MARK_GROUND: EdgeMark["lines"] = [
	Array.from({ length: 8 }, (_, index): [number, number] => {
		const angle = ((index + 0.5) * Math.PI) / 4;
		return [Math.cos(angle), Math.sin(angle)];
	}),
];

const FILL_ALPHA = 0.35;
const EDGE_ALPHA = 0.6;
const EMPTY_ALPHA = 0.4;
/** The scales, in CSS pixels for each world unit, where minor contours start and stop fading. */
const MINOR_CONTOUR_FADE = { from: 1.5, to: 6 };

function trace(context: DrawContext, outline: Array<ScreenPoint>): void {
	context.beginPath();
	for (const [index, { x, y }] of outline.entries()) {
		if (index === 0) {
			context.moveTo(x, y);
		} else {
			context.lineTo(x, y);
		}
	}
	context.closePath();
}

function traceRing(context: DrawContext, { points }: ContourRing): void {
	context.moveTo(points[0] ?? 0, points[1] ?? 0);
	for (let index = 2; index < points.length; index += 2) {
		context.lineTo(points[index] ?? 0, points[index + 1] ?? 0);
	}
	context.closePath();
}

/** Whether any of a ring can be in the viewport, from the box around it. */
function isVisible(
	ring: ContourRing,
	height: number,
	projection: Projection,
	viewport: Viewport,
): boolean {
	const corners = [
		{ x: ring.minX, z: ring.minZ },
		{ x: ring.maxX, z: ring.minZ },
		{ x: ring.minX, z: ring.maxZ },
		{ x: ring.maxX, z: ring.maxZ },
	].map(({ x, z }) => projection.point({ x, y: height, z }));
	return (
		corners.some(({ x }) => x >= 0) &&
		corners.some(({ x }) => x <= viewport.width) &&
		corners.some(({ y }) => y >= 0) &&
		corners.some(({ y }) => y <= viewport.height)
	);
}

function drawContours(
	context: DrawContext,
	{ layout, viewport, palette }: Scene,
	projection: Projection,
): void {
	const { from, to } = MINOR_CONTOUR_FADE;
	const minorAlpha = Math.min(1, Math.max(0, (projection.scale - from) / (to - from)));
	const { pixelRatio: ratio } = viewport;
	context.lineWidth = CONTOUR_WIDTH;
	for (const { height, major, rings } of layout.contours) {
		const alpha = major ? 1 : minorAlpha;
		const visible =
			alpha === 0 ? [] : rings.filter((ring) => isVisible(ring, height, projection, viewport));
		if (visible.length === 0) {
			continue;
		}
		const [a, b, c, d, e, f] = projection.plane(height);
		context.setTransform(a * ratio, b * ratio, c * ratio, d * ratio, e * ratio, f * ratio);
		context.beginPath();
		for (const ring of visible) {
			traceRing(context, ring);
		}
		// The path is in place, so the line keeps one width however the ground is tilted.
		context.setTransform(ratio, 0, 0, ratio, 0, 0);
		context.globalAlpha = alpha;
		context.strokeStyle = major ? palette.contourMajor : palette.contour;
		context.stroke();
	}
}

/** A connection on screen, with what sets its look. */
interface Line {
	points: [ScreenPoint, ScreenPoint, ScreenPoint, ScreenPoint];
	change: EdgeChange;
	isConfirmed: boolean;
	isActive: boolean;
	/** The radius of the point it ends at. */
	rim: number;
}

const markOf = (change: EdgeChange | undefined): EdgeMark | undefined =>
	edgeMarks.find((mark) => mark.change === change);

/** The same for every edge of one look. The changes with no mark all look alike. */
const lookKey = ({
	isActive,
	isConfirmed,
	change,
}: Pick<Line, "isActive" | "isConfirmed"> & { change?: EdgeChange | undefined }): string =>
	[isActive, isConfirmed, markOf(change)?.change].join();

const distance = (a: ScreenPoint, b: ScreenPoint): number => Math.hypot(b.x - a.x, b.y - a.y);

/** Adds an arrow to the path, its tip on the rim of the point the line ends at. */
function traceArrow(context: DrawContext, { points, rim }: Line): void {
	const [start, , last, end] = points;
	const length = distance(start, end);
	const from = distance(last, end) < SAME_PLACE ? start : last;
	const along = distance(from, end);
	// Two ends at one place on screen have no direction, so the arrow points down.
	const direction =
		along < SAME_PLACE
			? { x: 0, y: 1 }
			: { x: (end.x - from.x) / along, y: (end.y - from.y) / along };
	const size = Math.min(ARROW_LENGTH, Math.max(SHORTEST_ARROW, length * ARROW_PART));
	const at = (back: number, side: number): [number, number] => [
		end.x - direction.x * back - direction.y * side,
		end.y - direction.y * back + direction.x * side,
	];
	context.moveTo(...at(rim, 0));
	context.lineTo(...at(rim + size, size * ARROW_HALF_WIDTH));
	context.lineTo(...at(rim + size, -size * ARROW_HALF_WIDTH));
	context.closePath();
}

/** Adds a shape's lines to the path, around the middle of a curve. */
function traceShape(
	context: DrawContext,
	{ points: [start, first, second, end] }: Line,
	shape: EdgeMark["lines"],
	size: number,
): void {
	const x = (start.x + 3 * first.x + 3 * second.x + end.x) / 8;
	const y = (start.y + 3 * first.y + 3 * second.y + end.y) / 8;
	for (const line of shape) {
		for (const [index, [right, down]] of line.entries()) {
			if (index === 0) {
				context.moveTo(x + right * size, y + down * size);
			} else {
				context.lineTo(x + right * size, y + down * size);
			}
		}
	}
}

/** Draws the lines of one look, then their arrows, then their marks. Each is one path. */
function drawLines(
	context: DrawContext,
	lines: Array<Line>,
	look: Pick<Line, "isActive" | "isConfirmed">,
	mark: EdgeMark | undefined,
	palette: TerrainPalette,
): void {
	const color = palette[mark?.color ?? (look.isActive ? "edgeActive" : "edge")];
	context.globalAlpha = look.isActive ? 1 : EDGE_ALPHA;
	context.beginPath();
	for (const {
		points: [start, first, second, end],
	} of lines) {
		context.moveTo(start.x, start.y);
		context.bezierCurveTo(first.x, first.y, second.x, second.y, end.x, end.y);
	}
	context.setLineDash(look.isConfirmed ? [] : EDGE_DASH);
	context.lineWidth = look.isActive ? ACTIVE_WIDTH : EDGE_WIDTH;
	context.strokeStyle = color;
	context.stroke();
	context.setLineDash([]);

	context.beginPath();
	for (const line of lines) {
		traceArrow(context, line);
	}
	context.fillStyle = color;
	context.fill();

	if (mark === undefined) {
		return;
	}
	context.globalAlpha = 1;
	// The line would run through the mark, and could be taken for a part of it.
	context.beginPath();
	for (const line of lines) {
		traceShape(context, line, MARK_GROUND, MARK_SIZE + MARK_ROOM);
	}
	context.fillStyle = palette.background;
	context.fill();
	context.beginPath();
	for (const line of lines) {
		traceShape(context, line, mark.lines, MARK_SIZE);
	}
	context.lineWidth = MARK_WIDTH;
	context.strokeStyle = color;
	context.stroke();
}

const placeKey = ({ x, z }: WorldPoint): string => `${x} ${z}`;

function drawEdges(
	context: DrawContext,
	{ edges, palette }: Scene,
	projection: Projection,
	selected: ReadonlySet<string>,
	points: Array<TerrainPoint>,
): void {
	const rims = new Map(points.map((point) => [placeKey(point.position), radiusOf(point)]));
	const looks = new Map<string, Array<Line>>();
	for (const { curve, pairs, status, change } of edges.edges) {
		const [from, first, second, to] = curve;
		const line: Line = {
			points: [
				projection.point(from),
				projection.point(first),
				projection.point(second),
				projection.point(to),
			],
			change,
			isConfirmed: status === "resolved",
			isActive: pairs.some(
				({ sourceFileId, targetFileId }) =>
					selected.has(sourceFileId) || selected.has(targetFileId),
			),
			rim: rims.get(placeKey(to)) ?? POINT_RADIUS,
		};
		const key = lookKey(line);
		const alike = looks.get(key) ?? [];
		looks.set(key, alike);
		alike.push(line);
	}
	// The selection's edges come last, over the others, and the changed ones over the kept.
	for (const isActive of [false, true]) {
		for (const mark of [undefined, ...edgeMarks]) {
			for (const isConfirmed of [false, true]) {
				const lines = looks.get(lookKey({ isActive, isConfirmed, change: mark?.change }));
				if (lines !== undefined) {
					drawLines(context, lines, { isActive, isConfirmed }, mark, palette);
				}
			}
		}
	}
}

/** Whether a point is a system or a subsystem. A group has its subsystem's ID, and is only a part of it. */
const isArea = ({ kind }: TerrainPoint): boolean => kind === "system" || kind === "subsystem";

const radiusOf = ({ kind }: TerrainPoint): number =>
	kind === "group" ? GROUP_RADIUS : POINT_RADIUS;

function drawPoint(
	context: DrawContext,
	point: TerrainPoint,
	projection: Projection,
	color: string,
): void {
	const { x, y } = projection.point(point.position);
	context.beginPath();
	context.arc(x, y, radiusOf(point), 0, 2 * Math.PI);
	context.globalAlpha = point.fileIds.length === 0 ? EMPTY_ALPHA : 1;
	context.fillStyle = color;
	context.fill();
}

/**
 * Draws a scene once, over the whole viewport, and leaves the context's state as it was. It
 * schedules nothing: call it again when the scene changes. An empty viewport draws nothing.
 *
 * @param context The context of a canvas that the caller sized to the viewport times its ratio.
 */
export function draw(context: DrawContext, scene: Scene): void {
	const { layout, view, viewport, level, palette } = scene;
	const { selectedFileId, selectedAreaId, hiddenFileIds } = scene;
	const { width, height, pixelRatio } = viewport;
	if (!(width > 0 && height > 0)) {
		return;
	}
	const projection = projectionOf(layout, view, viewport);
	const file =
		selectedAreaId === undefined
			? layout.files.find(({ fileId }) => fileId === selectedFileId)
			: undefined;
	const activeAreas = new Set(
		selectedAreaId === undefined
			? [...(file?.systemIds ?? []), ...(file?.subsystemIds ?? [])]
			: [selectedAreaId],
	);
	const selected =
		selectedAreaId === undefined
			? new Set(selectedFileId === undefined ? [] : [selectedFileId])
			: filesInArea(layout, selectedAreaId);
	const regions = layout.regions.map((region) => ({
		region,
		outline: projection.border(region),
		active: activeAreas.has(region.id),
	}));

	context.save();
	context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
	context.globalAlpha = 1;
	context.fillStyle = palette.background;
	context.fillRect(0, 0, width, height);
	context.globalAlpha = FILL_ALPHA;
	context.fillStyle = palette.fill;
	for (const { outline } of regions) {
		trace(context, outline);
		context.fill();
	}
	drawContours(context, scene, projection);
	for (const { region, outline, active } of regions) {
		trace(context, outline);
		context.globalAlpha = active || region.state === "touched" ? 1 : EMPTY_ALPHA;
		context.lineWidth = BORDER_WIDTH[region.kind];
		context.strokeStyle = active ? palette.borderActive : palette.border;
		context.stroke();
	}
	const points = pointsAt(layout, level, selectedFileId, hiddenFileIds);
	drawEdges(context, scene, projection, selected, points);
	for (const point of points) {
		const isSelected =
			file === undefined
				? isArea(point) && point.id === selectedAreaId
				: [...point.fileIds, ...point.hiddenFileIds].includes(file.fileId);
		drawPoint(context, point, projection, isSelected ? palette.pointActive : palette.point);
	}
	context.restore();
}
