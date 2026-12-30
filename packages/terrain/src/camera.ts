import type { DependencyEdge } from "@mergemap/contracts";
import type { Level } from "@mergemap/graph";
import { OrthographicCamera, Vector3 } from "three";

import { SUBSYSTEM_SIZE } from "./layout";
import type { Region, TerrainLayout } from "./layout";
import { edgesAt, middleOf, regionOf, targetOf } from "./scene";
import type { GroundPoint, WorldPoint } from "./types";

/** A point on screen, in CSS pixels from the viewport's top left, or a distance in them. */
export interface ScreenPoint {
	x: number;
	y: number;
}

/** The drawing's size in CSS pixels, and how many canvas pixels each one has. */
export interface Viewport {
	width: number;
	height: number;
	pixelRatio: number;
}

/**
 * How a reviewer looks at the terrain: the ground point at the viewport's center, the camera's
 * two angles in radians, and a zoom where 1 shows the whole map.
 */
export interface View {
	x: number;
	z: number;
	yaw: number;
	pitch: number;
	zoom: number;
}

/** Two fingers: the point between them and how far apart they are. */
export interface Pinch {
	midpoint: ScreenPoint;
	distance: number;
}

/** The six numbers of a canvas transform, in the order `setTransform` takes them. */
export type PlaneTransform = [a: number, b: number, c: number, d: number, e: number, f: number];

/** Takes the terrain to the screen. Straight lines stay straight, and parallel ones parallel. */
export interface Projection {
	/** CSS pixels for each world unit across the screen. */
	scale: number;
	point(world: WorldPoint): ScreenPoint;
	/** A region's outline, with room for its highest point, so its files are always inside. */
	border(region: Region): Array<ScreenPoint>;
	/** The transform from x and z, at one height, to CSS pixels. */
	plane(height: number): PlaneTransform;
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

export const MIN_ZOOM = 0.32;
export const MAX_ZOOM = 12;
export const MIN_PITCH = radians(5);
export const MAX_PITCH = radians(89);
const INITIAL_PITCH = radians(40);
const INITIAL_YAW = radians(-20);

/** How wide a subsystem is on screen, in CSS pixels, when a reviewer starts to see subsystems. */
const SUBSYSTEM_LEVEL_SIZE = 240;
/** How much closer files start to show. */
const FILE_LEVEL_RATIO = 2;
/** How far past a threshold the zoom goes before the level changes back. */
const HYSTERESIS = 1.1;
/** Where `frame` zooms to, against the zoom where subsystems start. Each is past hysteresis. */
const FRAME_ZOOM: Record<Level, number> = { system: 0.8, subsystem: 1.5, file: 3 };

const clamp = (value: number, least: number, most: number): number =>
	Math.min(most, Math.max(least, value));

const isEmpty = ({ width, height }: Viewport): boolean => !(width > 0 && height > 0);

/** CSS pixels for each world unit at zoom 1: the whole map, at the first pitch and any yaw. */
function baseScale({ extent }: TerrainLayout, viewport: Viewport): number {
	const across = Math.hypot(extent.width, extent.depth);
	const tall = across * Math.sin(INITIAL_PITCH) + extent.height * Math.cos(INITIAL_PITCH);
	return Math.min(viewport.width / across, viewport.height / tall);
}

/** Three.js's camera for a view, with its axes in the terrain's space. */
function cameraOf(layout: TerrainLayout, view: View, { width, height }: Viewport) {
	const { extent } = layout;
	const distance = Math.hypot(extent.width, extent.depth, extent.height);
	const target = new Vector3(view.x, 0, view.z);
	const camera = new OrthographicCamera(
		-width / 2,
		width / 2,
		height / 2,
		-height / 2,
		0,
		2 * distance,
	);
	camera.position
		.set(
			Math.sin(view.yaw) * Math.cos(view.pitch),
			Math.sin(view.pitch),
			Math.cos(view.yaw) * Math.cos(view.pitch),
		)
		.multiplyScalar(distance)
		.add(target);
	camera.lookAt(target);
	camera.zoom = baseScale(layout, { width, height, pixelRatio: 1 }) * view.zoom;
	camera.updateProjectionMatrix();
	camera.updateMatrixWorld();
	const right = new Vector3();
	const up = new Vector3();
	const back = new Vector3();
	camera.matrixWorld.extractBasis(right, up, back);
	return { camera, scale: camera.zoom, right, up, back };
}

type Camera = ReturnType<typeof cameraOf>;

/** The ground point that a world point stands in front of. */
function groundBehind({ back }: Camera, point: Vector3): GroundPoint {
	const ground = point.clone().addScaledVector(back, -point.y / back.y);
	return { x: ground.x, z: ground.z };
}

/** How far the ground moves under a point that moves by a distance on screen. */
const groundMove = (camera: Camera, by: ScreenPoint): GroundPoint =>
	groundBehind(
		camera,
		new Vector3()
			.addScaledVector(camera.right, by.x / camera.scale)
			.addScaledVector(camera.up, -by.y / camera.scale),
	);

/** The convex hull of some points on screen. */
function hullOf(points: Array<ScreenPoint>): Array<ScreenPoint> {
	const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
	const chain = (ordered: Array<ScreenPoint>): Array<ScreenPoint> => {
		const hull: Array<ScreenPoint> = [];
		for (const point of ordered) {
			let last = hull.at(-1);
			let before = hull.at(-2);
			while (
				last !== undefined &&
				before !== undefined &&
				(last.x - before.x) * (point.y - before.y) <= (last.y - before.y) * (point.x - before.x)
			) {
				hull.pop();
				last = hull.at(-1);
				before = hull.at(-2);
			}
			hull.push(point);
		}
		return hull.slice(0, -1);
	};
	return [...chain(sorted), ...chain(sorted.reverse())];
}

/** Projects the terrain for a view. An empty viewport projects as one of a single pixel. */
export function projectionOf(layout: TerrainLayout, view: View, viewport: Viewport): Projection {
	const size = isEmpty(viewport) ? { width: 1, height: 1, pixelRatio: 1 } : viewport;
	const { camera, scale } = cameraOf(layout, view, size);
	const point = ({ x, y, z }: WorldPoint): ScreenPoint => {
		const projected = new Vector3(x, y, z).project(camera);
		return {
			x: ((projected.x + 1) / 2) * size.width,
			y: ((1 - projected.y) / 2) * size.height,
		};
	};
	return {
		scale,
		point,
		border({ border, height }) {
			const outline: Array<ScreenPoint> = [];
			for (let index = 0; index < border.length; index += 2) {
				const x = border[index] ?? 0;
				const z = border[index + 1] ?? 0;
				outline.push(point({ x, y: 0, z }), point({ x, y: height, z }));
			}
			return hullOf(outline);
		},
		plane(height) {
			const origin = point({ x: 0, y: height, z: 0 });
			const alongX = point({ x: 1, y: height, z: 0 });
			const alongZ = point({ x: 0, y: height, z: 1 });
			return [
				alongX.x - origin.x,
				alongX.y - origin.y,
				alongZ.x - origin.x,
				alongZ.y - origin.y,
				origin.x,
				origin.y,
			];
		},
	};
}

/** The whole map, as a review opens. */
export function initialView({ extent }: TerrainLayout): View {
	return {
		x: extent.width / 2,
		z: extent.depth / 2,
		yaw: INITIAL_YAW,
		pitch: INITIAL_PITCH,
		zoom: 1,
	};
}

/** Moves the terrain with the pointer, by a distance in CSS pixels. */
export function pan(layout: TerrainLayout, view: View, viewport: Viewport, by: ScreenPoint): View {
	if (isEmpty(viewport)) {
		return view;
	}
	const move = groundMove(cameraOf(layout, view, viewport), by);
	return { ...view, x: view.x - move.x, z: view.z - move.z };
}

/** Turns the camera around the ground point at the viewport's center, by two angles in radians. */
export function orbit(view: View, by: { yaw: number; pitch: number }): View {
	return {
		...view,
		yaw: view.yaw + by.yaw,
		pitch: clamp(view.pitch + by.pitch, MIN_PITCH, MAX_PITCH),
	};
}

/** Zooms to a value, held to the limits, and keeps what is at a screen point where it is. */
export function zoomAt(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	zoom: number,
	at: ScreenPoint,
): View {
	const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
	if (isEmpty(viewport)) {
		return view;
	}
	const fromCenter = groundMove(cameraOf(layout, view, viewport), {
		x: at.x - viewport.width / 2,
		y: at.y - viewport.height / 2,
	});
	const part = 1 - view.zoom / next;
	return {
		...view,
		x: view.x + fromCenter.x * part,
		z: view.z + fromCenter.z * part,
		zoom: next,
	};
}

/** Follows two fingers: what was between them stays between them. */
export function pinch(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	from: Pinch,
	to: Pinch,
): View {
	// Two fingers at one point have no distance to scale by.
	const ratio = from.distance > 0 && to.distance > 0 ? to.distance / from.distance : 1;
	const zoomed = zoomAt(layout, view, viewport, view.zoom * ratio, from.midpoint);
	return pan(layout, zoomed, viewport, {
		x: to.midpoint.x - from.midpoint.x,
		y: to.midpoint.y - from.midpoint.y,
	});
}

/**
 * The zoom where subsystems start to show, from their size on screen. It's held to a range that
 * leaves room for all three levels, however large the map is.
 */
const subsystemZoom = (layout: TerrainLayout, viewport: Viewport): number =>
	clamp(
		SUBSYSTEM_LEVEL_SIZE / (SUBSYSTEM_SIZE * baseScale(layout, viewport)),
		MIN_ZOOM * 2,
		MAX_ZOOM / 4,
	);

/**
 * The level a view shows. Pass the level it showed before, so a zoom that rests on a threshold
 * doesn't flicker between two.
 */
export function levelAt(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	before?: Level,
): Level {
	if (isEmpty(viewport)) {
		return before ?? "system";
	}
	const start = subsystemZoom(layout, viewport);
	const isPast = (threshold: number, wasPast: boolean): boolean => {
		const held = before === undefined ? 1 : wasPast ? 1 / HYSTERESIS : HYSTERESIS;
		return view.zoom >= threshold * held;
	};
	if (isPast(start * FILE_LEVEL_RATIO, before === "file")) {
		return "file";
	}
	return isPast(start, before !== "system") ? "subsystem" : "system";
}

/**
 * Centers what a level shows of a file: its system's peaks, its subsystem's summit or the file.
 * The view then shows that level, at the angles it had. A file with no single owner at the level
 * is centered itself, and one with no place on the map leaves the view as it is.
 */
export function frame(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	fileId: string,
	level: Level,
): View {
	return centerOn(layout, view, viewport, targetOf(layout, fileId, level), level);
}

/**
 * Centers a system or a subsystem, at the angles the view has: the middle of its peaks, or its
 * label's place when it has no changed file. The view then shows the level the area is at.
 */
export function frameArea(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	areaId: string,
): View {
	const region = regionOf(layout, areaId);
	return region === undefined
		? view
		: centerOn(layout, view, viewport, middleOf(layout, region), region.kind);
}

/** Centers a point, at a zoom that shows a level. With no point the view stays as it is. */
function centerOn(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	target: WorldPoint | undefined,
	level: Level,
): View {
	if (isEmpty(viewport) || target === undefined) {
		return view;
	}
	const { x, y, z } = target;
	return {
		...view,
		...groundBehind(cameraOf(layout, view, viewport), new Vector3(x, y, z)),
		zoom: subsystemZoom(layout, viewport) * FRAME_ZOOM[level],
	};
}

/**
 * Shows a file with everything it connects to directly, at the angles the view has.
 *
 * @param margin The CSS pixels to keep free on each side, for labels.
 */
export function fitConnections(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	edges: Array<DependencyEdge>,
	fileId: string,
	margin: number,
): View {
	const target = targetOf(layout, fileId, "file");
	if (isEmpty(viewport) || target === undefined) {
		return view;
	}
	const connected = edgesAt(layout, edges, "file", fileId).edges.filter(
		({ source, target: end }) => source.id === fileId || end.id === fileId,
	);
	const points = [target, ...connected.flatMap(({ curve }) => curve)];
	return fitPoints(layout, view, viewport, points, "file", margin);
}

/**
 * Shows a system or a subsystem with everything it connects to directly, at the angles the view
 * has. The connections may be far apart, so the view may then show whole systems. An area with no
 * connection is centered.
 *
 * @param margin The CSS pixels to keep free on each side, for labels.
 */
export function fitArea(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	edges: Array<DependencyEdge>,
	areaId: string,
	margin: number,
): View {
	const region = regionOf(layout, areaId);
	if (isEmpty(viewport) || region === undefined) {
		return view;
	}
	const connected = edgesAt(layout, edges, region.kind).edges.filter(({ source, target }) =>
		[source, target].some(({ kind, id }) => kind === region.kind && id === areaId),
	);
	return connected.length === 0
		? frameArea(layout, view, viewport, areaId)
		: fitPoints(
				layout,
				view,
				viewport,
				connected.flatMap(({ curve }) => curve),
				region.kind,
				margin,
			);
}

/** Shows every one of some points. Close ones fill no more than `frame` shows at the level. */
function fitPoints(
	layout: TerrainLayout,
	view: View,
	viewport: Viewport,
	points: Array<WorldPoint>,
	level: Level,
	margin: number,
): View {
	const camera = cameraOf(layout, view, viewport);
	const { right, up } = camera;
	const box = { left: Infinity, right: -Infinity, bottom: Infinity, top: -Infinity };
	for (const { x, y, z } of points) {
		const point = new Vector3(x, y, z);
		box.left = Math.min(box.left, point.dot(right));
		box.right = Math.max(box.right, point.dot(right));
		box.bottom = Math.min(box.bottom, point.dot(up));
		box.top = Math.max(box.top, point.dot(up));
	}
	const middle = new Vector3()
		.addScaledVector(right, (box.left + box.right) / 2)
		.addScaledVector(up, (box.bottom + box.top) / 2);
	const base = baseScale(layout, viewport);
	const zoom = Math.min(
		(viewport.width - 2 * margin) / (base * (box.right - box.left)),
		(viewport.height - 2 * margin) / (base * (box.top - box.bottom)),
		subsystemZoom(layout, viewport) * FRAME_ZOOM[level],
	);
	return { ...view, ...groundBehind(camera, middle), zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM) };
}
