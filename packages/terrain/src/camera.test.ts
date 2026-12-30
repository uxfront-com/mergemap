import { expect, test } from "vitest";

import {
	fitConnections,
	frame,
	initialView,
	levelAt,
	MAX_PITCH,
	MAX_ZOOM,
	MIN_PITCH,
	MIN_ZOOM,
	orbit,
	pan,
	pinch,
	projectionOf,
	zoomAt,
} from "./camera";
import type { ScreenPoint, View } from "./camera";
import { layoutTerrain } from "./layout";
import { edgesAt } from "./scene";
import { edge, fileChange, outlineOf, reviewOf, unchangedFile } from "./test-support";
import type { WorldPoint } from "./types";

const review = reviewOf([5, 2, 0], [1]);
const layout = layoutTerrain({
	...review,
	files: [...review.files, fileChange("notes", "notes.txt", [])],
	unchangedFiles: [unchangedFile("still", ["a2"]), unchangedFile("adrift", [])],
});
const viewport = { width: 1280, height: 800, pixelRatio: 2 };
const phone = { width: 390, height: 700, pixelRatio: 3 };
const levels = ["system", "subsystem", "file"] as const;

/** A view away from every default, so no term of a formula is zero. */
const turned: View = { ...initialView(layout), x: 70, z: 40, yaw: 0.7, pitch: 0.4, zoom: 1.7 };

const screenOf = (view: View, point: WorldPoint) =>
	projectionOf(layout, view, viewport).point(point);

function expectSamePlace(
	actual: { x: number; y: number },
	expected: { x: number; y: number },
): void {
	expect(actual.x).toBeCloseTo(expected.x, 6);
	expect(actual.y).toBeCloseTo(expected.y, 6);
}

function expectSameView(actual: View, expected: View): void {
	for (const key of ["x", "z", "yaw", "pitch", "zoom"] as const) {
		expect(actual[key]).toBeCloseTo(expected[key], 9);
	}
}

/** The first file of the first subsystem, on its peak. */
const summit = layout.files.find(({ fileId }) => fileId === "a0-00")?.position ?? {
	x: 0,
	y: 0,
	z: 0,
};

test("T8: zoom holds the world point under the pointer, on the ground and on a peak", () => {
	for (const point of [summit, { ...summit, y: 0 }]) {
		const pointer = screenOf(turned, point);
		for (const zoom of [0.5, 1.8, 9]) {
			expectSamePlace(screenOf(zoomAt(layout, turned, viewport, zoom, pointer), point), pointer);
		}
	}
});

test("T9: zoom takes any fraction, and the inverse zoom returns to the first view", () => {
	const pointer = { x: 200.5, y: 611.25 };
	let view = turned;
	for (let step = 0; step < 40; step += 1) {
		const next = view.zoom * 1.0137;
		view = zoomAt(layout, view, viewport, next, pointer);
		expect(view.zoom).toBe(next);
	}
	expectSameView(zoomAt(layout, view, viewport, turned.zoom, pointer), turned);
});

test("T10: at a zoom limit, the pointer's point and the pan stay", () => {
	const pointer = screenOf(turned, summit);
	for (const [zoom, limit] of [
		[50, MAX_ZOOM],
		[0.01, MIN_ZOOM],
	] as const) {
		const atLimit = zoomAt(layout, turned, viewport, zoom, pointer);
		expect(atLimit.zoom).toBe(limit);
		expectSamePlace(screenOf(atLimit, summit), pointer);
		expect(zoomAt(layout, atLimit, viewport, zoom, { x: 3, y: 5 })).toEqual(atLimit);
	}
});

test("T11: a pinch carries the file on a peak with its midpoint", () => {
	expect(summit.y).toBeGreaterThan(0);
	const from = { midpoint: screenOf(turned, summit), distance: 120 };
	const to = { midpoint: { x: 900, y: 130 }, distance: 210 };
	const pinched = pinch(layout, turned, viewport, from, to);

	expectSamePlace(screenOf(pinched, summit), to.midpoint);
	expect(pinched.zoom).toBeCloseTo((turned.zoom * 210) / 120, 9);
});

test("T12: an orbit after a pan keeps the ground point at the viewport's center", () => {
	const panned = pan(layout, turned, viewport, { x: -130, y: 75 });
	const center = { x: viewport.width / 2, y: viewport.height / 2 };
	const pivot = { x: panned.x, y: 0, z: panned.z };

	expectSamePlace(screenOf(panned, pivot), center);
	for (const by of [
		{ yaw: 1.3, pitch: 0.2 },
		{ yaw: -4, pitch: 9 },
		{ yaw: 0, pitch: -9 },
	]) {
		expectSamePlace(screenOf(orbit(panned, by), pivot), center);
	}
});

test("a pan moves every point with the pointer", () => {
	const before = screenOf(turned, summit);
	const after = screenOf(pan(layout, turned, viewport, { x: 41, y: -23 }), summit);

	expectSamePlace(after, { x: before.x + 41, y: before.y - 23 });
});

test("an orbit holds the pitch to its limits", () => {
	expect(orbit(turned, { yaw: 0, pitch: 9 }).pitch).toBe(MAX_PITCH);
	expect(orbit(turned, { yaw: 0, pitch: -9 }).pitch).toBe(MIN_PITCH);
});

test("two fingers at one point move the map and don't zoom it", () => {
	const at = { midpoint: { x: 10, y: 10 }, distance: 0 };
	const to = { midpoint: { x: 30, y: 10 }, distance: 50 };

	for (const view of [
		pinch(layout, turned, viewport, at, to),
		pinch(layout, turned, viewport, to, at),
		pinch(layout, turned, viewport, at, at),
	]) {
		expect(view.zoom).toBe(turned.zoom);
		expect(Number.isFinite(view.x + view.z)).toBe(true);
	}
});

test("the first view shows every region whole, at any yaw", () => {
	for (const size of [viewport, phone, { width: 2000, height: 300, pixelRatio: 1 }]) {
		for (let yaw = 0; yaw < 6.2; yaw += 0.2) {
			const projection = projectionOf(layout, { ...initialView(layout), yaw }, size);
			for (const { x, y } of layout.regions.flatMap((region) => projection.border(region))) {
				expect(x).toBeGreaterThan(0);
				expect(x).toBeLessThan(size.width);
				expect(y).toBeGreaterThan(0);
				expect(y).toBeLessThan(size.height);
			}
		}
	}
	expect(levelAt(layout, initialView(layout), viewport)).toBe("system");
});

test("the limits are the interface's: 32% to 1200%, and 5° to 89°", () => {
	expect([MIN_ZOOM, MAX_ZOOM]).toEqual([0.32, 12]);
	expect(MIN_PITCH).toBeCloseTo((5 / 180) * Math.PI, 12);
	expect(MAX_PITCH).toBeCloseTo((89 / 180) * Math.PI, 12);
	expect(orbit(turned, { yaw: 0.25, pitch: 0.1 })).toEqual({ ...turned, yaw: 0.95, pitch: 0.5 });
});

test("a region's outline is convex, and holds its border on the ground and raised", () => {
	const projection = projectionOf(layout, turned, viewport);
	for (const region of layout.regions) {
		const outline = projection.border(region);
		const expected = outlineOf(region.border).flatMap(({ x, y: z }) =>
			[0, region.height].map((y) => projection.point({ x, y, z })),
		);
		const isExpected = (corner: ScreenPoint): boolean =>
			expected.some(({ x, y }) => x === corner.x && y === corner.y);
		expect(outline.length).toBeGreaterThan(2);
		expect(outline.every(isExpected)).toBe(true);
		expect(new Set(outline.map(({ x, y }) => `${x} ${y}`)).size).toBe(outline.length);
		// Each of them is on the inner side of every side, or on it.
		for (const [index, from] of outline.entries()) {
			const to = outline[(index + 1) % outline.length] ?? from;
			const length = Math.hypot(to.x - from.x, to.y - from.y);
			for (const { x, y } of expected) {
				const side = (to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x);
				expect(side / length).toBeGreaterThan(-1e-6);
			}
		}
	}
});

test("fitting connections fills the viewport up to the margin, whichever side is short", () => {
	const margin = 30;
	const edges = [edge("a0-00", "b0-00")];
	const curve = edgesAt(layout, edges, "file").edges.flatMap((drawn) => drawn.curve);
	for (const size of [
		{ width: 300, height: 2000, pixelRatio: 1 },
		{ width: 4000, height: 260, pixelRatio: 1 },
	]) {
		const view = fitConnections(layout, turned, size, edges, "a0-00", margin);
		const points = curve.map((point) => projectionOf(layout, view, size).point(point));
		const left = Math.min(...points.map(({ x }) => x));
		const right = Math.max(...points.map(({ x }) => x));
		const top = Math.min(...points.map(({ y }) => y));
		const bottom = Math.max(...points.map(({ y }) => y));
		const free =
			size.width < size.height ? [left, size.width - right] : [top, size.height - bottom];
		expect(free[0]).toBeCloseTo(margin, 6);
		expect(free[1]).toBeCloseTo(margin, 6);
	}
});

test("subsystems show at a lower zoom on a larger screen", () => {
	const view = { ...turned, zoom: 2 };

	expect(levelAt(layout, view, viewport)).not.toBe("system");
	expect(levelAt(layout, view, phone)).toBe("system");
});

test("a plane's transform agrees with the projection of each of its points", () => {
	const projection = projectionOf(layout, turned, viewport);
	const [a, b, c, d, e, f] = projection.plane(summit.y);

	expectSamePlace(
		{ x: a * summit.x + c * summit.z + e, y: b * summit.x + d * summit.z + f },
		projection.point(summit),
	);
});

const levelOf = (zoom: number, before?: (typeof levels)[number]) =>
	levelAt(layout, { ...turned, zoom }, viewport, before);

test("a level holds while the zoom rests near the threshold it crossed", () => {
	const zooms = Array.from({ length: 400 }, (_, index) => MIN_ZOOM * 1.0091 ** index);
	const start = zooms.find((zoom) => levelOf(zoom) === "subsystem") ?? 0;
	const files = zooms.find((zoom) => levelOf(zoom) === "file") ?? 0;

	expect(start).toBeGreaterThan(MIN_ZOOM);
	expect(files).toBeGreaterThan(start);
	for (const wobble of [0.97, 1.03]) {
		expect(levelOf(start * wobble, "system")).toBe("system");
		expect(levelOf(start * wobble, "subsystem")).toBe("subsystem");
		expect(levelOf(files * wobble, "subsystem")).toBe("subsystem");
		expect(levelOf(files * wobble, "file")).toBe("file");
	}
	expect(levelOf(MAX_ZOOM, "system")).toBe("file");
	expect(levelOf(MIN_ZOOM, "file")).toBe("system");
});

test("framing reaches each level on the smallest and the largest map", () => {
	const wide = Array.from({ length: 80 }, () => 1);
	for (const input of [reviewOf([1]), reviewOf(wide, wide, wide)]) {
		const map = layoutTerrain(input);
		for (const size of [viewport, { ...viewport, width: 3000, height: 2000 }, phone]) {
			for (const level of levels) {
				const view = frame(map, initialView(map), size, "a0-00", level);
				expect(view.zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
				expect(view.zoom).toBeLessThanOrEqual(MAX_ZOOM);
				expect(levelAt(map, view, size)).toBe(level);
			}
		}
	}
});

test("framing centers a file with no owner itself, and an unchanged one's owner", () => {
	const center = { x: viewport.width / 2, y: viewport.height / 2 };
	const notes = layout.files.find(({ fileId }) => fileId === "notes")?.position ?? summit;
	const owner = layout.regions.find(({ id }) => id === "a2")?.anchor ?? summit;

	for (const level of levels) {
		expectSamePlace(screenOf(frame(layout, turned, viewport, "notes", level), notes), center);
	}
	for (const level of ["subsystem", "file"] as const) {
		expectSamePlace(screenOf(frame(layout, turned, viewport, "still", level), owner), center);
	}
	// Its system has two peaks, which the camera centers as it does for a changed file there.
	expect(frame(layout, turned, viewport, "still", "system")).toEqual(
		frame(layout, turned, viewport, "a0-00", "system"),
	);
});

test("a file with no place on the map leaves the view as it is", () => {
	for (const fileId of ["adrift", "unknown"]) {
		for (const level of levels) {
			expect(frame(layout, turned, viewport, fileId, level)).toBe(turned);
		}
		expect(fitConnections(layout, turned, viewport, [], fileId, 10)).toBe(turned);
	}
});

test("fitting close connections zooms in as far as framing the file, and no further", () => {
	const closest = frame(layout, turned, viewport, "a0-00", "file").zoom;
	for (const edges of [[], [edge("a0-00", "a0-01")]]) {
		expect(fitConnections(layout, turned, viewport, edges, "a0-00", 10).zoom).toBe(closest);
	}
	const far = fitConnections(layout, turned, viewport, [edge("a0-00", "b0-00")], "a0-00", 10);
	expect(far.zoom).toBeLessThan(closest);
});

test("a margin wider than the viewport still gives a zoom inside the limits", () => {
	const edges = [edge("a0-00", "b0-00")];
	const view = fitConnections(layout, turned, viewport, edges, "a0-00", 5000);

	expect(view.zoom).toBe(MIN_ZOOM);
});

test.each([
	{ width: 0, height: 0, pixelRatio: 2 },
	{ width: 0, height: 800, pixelRatio: 2 },
	{ width: 800, height: 0, pixelRatio: 2 },
])("an empty viewport $width wide and $height high leaves every view as it is", (hidden) => {
	const at = { x: 0, y: 0 };
	const fingers = { midpoint: at, distance: 10 };

	expect(pan(layout, turned, hidden, { x: 5, y: 5 })).toBe(turned);
	expect(zoomAt(layout, turned, hidden, 3, at)).toBe(turned);
	expect(pinch(layout, turned, hidden, fingers, { midpoint: at, distance: 20 })).toBe(turned);
	expect(frame(layout, turned, hidden, "a0-00", "file")).toBe(turned);
	expect(fitConnections(layout, turned, hidden, [], "a0-00", 10)).toBe(turned);
	expect(levelAt(layout, turned, hidden, "file")).toBe("file");
	const { x, y } = projectionOf(layout, turned, hidden).point(summit);
	expect(Number.isFinite(x + y)).toBe(true);
});
