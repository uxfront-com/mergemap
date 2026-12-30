import type { Level } from "@mergemap/graph";

import { projectionOf } from "./camera";
import type { Projection, ScreenPoint, View, Viewport } from "./camera";
import type { ContourRing } from "./field";
import type { TerrainLayout } from "./layout";
import { filesInArea, pointsAt } from "./scene";
import type { TerrainEdges, TerrainPoint } from "./scene";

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
}

/** Line widths and radii, in CSS pixels. */
const CONTOUR_WIDTH = 0.75;
const BORDER_WIDTH = { system: 1.25, subsystem: 0.75 };
const EDGE_WIDTH = 1.25;
const ACTIVE_WIDTH = 2;
const POINT_RADIUS = 3;
const GROUP_RADIUS = 6;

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

function drawEdges(
	context: DrawContext,
	{ edges, palette }: Scene,
	projection: Projection,
	selected: ReadonlySet<string>,
): void {
	const drawn = edges.edges.map((edge) => ({
		curve: edge.curve,
		active: edge.pairs.some(
			({ sourceFileId, targetFileId }) => selected.has(sourceFileId) || selected.has(targetFileId),
		),
	}));
	// The selection's edges come last, over the others.
	for (const active of [false, true]) {
		context.beginPath();
		for (const { curve } of drawn.filter((edge) => edge.active === active)) {
			const [from, first, second, to] = curve;
			const start = projection.point(from);
			const one = projection.point(first);
			const two = projection.point(second);
			const end = projection.point(to);
			context.moveTo(start.x, start.y);
			context.bezierCurveTo(one.x, one.y, two.x, two.y, end.x, end.y);
		}
		context.globalAlpha = active ? 1 : EDGE_ALPHA;
		context.lineWidth = active ? ACTIVE_WIDTH : EDGE_WIDTH;
		context.strokeStyle = active ? palette.edgeActive : palette.edge;
		context.stroke();
	}
}

/** Whether a point is a system or a subsystem. A group has its subsystem's ID, and is only a part of it. */
const isArea = ({ kind }: TerrainPoint): boolean => kind === "system" || kind === "subsystem";

function drawPoint(
	context: DrawContext,
	{ kind, position, fileIds }: TerrainPoint,
	projection: Projection,
	color: string,
): void {
	const { x, y } = projection.point(position);
	context.beginPath();
	context.arc(x, y, kind === "group" ? GROUP_RADIUS : POINT_RADIUS, 0, 2 * Math.PI);
	context.globalAlpha = fileIds.length === 0 ? EMPTY_ALPHA : 1;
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
	const { layout, view, viewport, level, palette, selectedFileId, selectedAreaId } = scene;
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
	drawEdges(context, scene, projection, selected);
	for (const point of pointsAt(layout, level, selectedFileId)) {
		const isSelected =
			file === undefined
				? isArea(point) && point.id === selectedAreaId
				: point.fileIds.includes(file.fileId);
		drawPoint(context, point, projection, isSelected ? palette.pointActive : palette.point);
	}
	context.restore();
}
