import "@vitest/web-worker";
import { afterEach, expect, test, vi } from "vitest";

import { changedEdges } from "../packages/graph/src/index";
import type { ReviewEdge } from "../packages/graph/src/index";
import { fixtureNames, openFixture } from "../packages/replay/src/index";
import type { FixtureName } from "../packages/replay/src/index";
import {
	createLayoutWorker,
	draw,
	edgesAt,
	filesInArea,
	fitArea,
	fitConnections,
	frame,
	frameArea,
	initialView,
	layoutTerrain,
	levelAt,
	MAX_PITCH,
	MAX_ZOOM,
	MIN_PITCH,
	MIN_ZOOM,
	orbit,
	pan,
	pointsAt,
	projectionOf,
	zoomAt,
} from "../packages/terrain/src/index";
import type {
	Level,
	ScreenPoint,
	TerrainInput,
	TerrainLayout,
	View,
	Viewport,
	WorldPoint,
} from "../packages/terrain/src/index";
import {
	inAnotherOrder,
	isInside,
	outlineOf,
	palette,
	recorder,
} from "../packages/terrain/src/test-support";
import type { Call } from "../packages/terrain/src/test-support";

const levels: Array<Level> = ["system", "subsystem", "file"];
const desktop: Viewport = { width: 1280, height: 800, pixelRatio: 2 };
const phone: Viewport = { width: 390, height: 700, pixelRatio: 3 };
const radians = (degrees: number): number => (degrees * Math.PI) / 180;

interface Opened {
	input: TerrainInput;
	layout: TerrainLayout;
	/** What the change did to each of the input's edges. */
	reviewEdges: Array<ReviewEdge>;
}

async function open(name: FixtureName): Promise<Opened> {
	const input = (await openFixture(name)).review.manifest;
	return { input, layout: layoutTerrain(input), reviewEdges: changedEdges(input) };
}

function positionOf(layout: TerrainLayout, id: string): WorldPoint {
	const position = layout.files.find(({ fileId }) => fileId === id)?.position;
	if (position === undefined) {
		throw new Error(`The review has no changed file ${id}.`);
	}
	return position;
}

/** Everything one drawing calls. */
function drawingOf(
	{ layout, reviewEdges }: Pick<Opened, "layout" | "reviewEdges">,
	level: Level,
	view: View = initialView(layout),
	selectedFileId?: string,
	selectedAreaId?: string,
): Array<Call> {
	const { context, calls } = recorder();
	const edges = edgesAt(layout, reviewEdges, level, selectedFileId);
	const scene = { layout, view, viewport: desktop, level, edges, palette };
	draw(context, {
		...scene,
		...(selectedFileId !== undefined && { selectedFileId }),
		...(selectedAreaId !== undefined && { selectedAreaId }),
	});
	return calls;
}

/** How many connections the drawing has in a color. */
function curvesIn(calls: Array<Call>, color: string): number {
	let curves = 0;
	let total = 0;
	for (const { name, color: drawn } of calls) {
		curves = name === "beginPath" ? 0 : curves + (name === "bezierCurveTo" ? 1 : 0);
		total += name === "stroke" && drawn === color ? curves : 0;
	}
	return total;
}

/** The points each path drawn in a color goes through. */
function pathsIn(calls: Array<Call>, color: string): Array<Array<Array<number>>> {
	const paths: Array<Array<Array<number>>> = [];
	let path: Array<Array<number>> = [];
	for (const call of calls) {
		if (call.name === "beginPath") {
			path = [];
		} else if (call.name === "moveTo" || call.name === "lineTo") {
			path.push(call.args);
		} else if (call.name === "stroke" && call.color === color) {
			paths.push(path);
		}
	}
	return paths;
}

function expectAt(actual: ScreenPoint, x: number, y: number): void {
	expect(Math.abs(actual.x - x)).toBeLessThan(0.5);
	expect(Math.abs(actual.y - y)).toBeLessThan(0.5);
}

afterEach(() => {
	vi.useRealTimers();
});

test("Drawing: every call reaches the context it was given", async () => {
	const calls = drawingOf(await open("pr-482"), "file");
	const names = new Set(calls.map(({ name }) => name));

	expect([...names].sort()).toEqual([
		"arc",
		"beginPath",
		"bezierCurveTo",
		"closePath",
		"fill",
		"fillRect",
		"lineTo",
		"moveTo",
		"restore",
		"save",
		"setLineDash",
		"setTransform",
		"stroke",
	]);
	expect(calls[0]?.name).toBe("save");
	expect(calls.at(-1)?.name).toBe("restore");
	expect(calls.filter(({ name }) => name === "arc")).toHaveLength(18);
});

test.each(fixtureNames)("Stable: %s has one layout, in any input order", async (name) => {
	const { input, layout } = await open(name);

	expect(layoutTerrain(input)).toEqual(layout);
	expect(layoutTerrain(inAnotherOrder(input))).toEqual(layout);
});

test("Whole review: pr-482 has 6 systems, 18 files and 8 peaks among 21 subsystems", async () => {
	const { regions, files, totals } = (await open("pr-482")).layout;
	const subsystems = regions.filter(({ kind }) => kind === "subsystem");
	const peaks = subsystems.filter(({ state }) => state === "touched");

	expect(regions.filter(({ kind }) => kind === "system")).toHaveLength(6);
	expect(files).toHaveLength(18);
	expect(totals).toMatchObject({ files: 18, single: 18 });
	expect(peaks).toHaveLength(8);
	expect(subsystems.filter(({ state }) => state === "empty")).toHaveLength(13);
	for (const { anchor } of peaks) {
		expect(
			files.filter(({ position }) => position.x === anchor.x && position.z === anchor.z),
		).toHaveLength(1);
	}
});

test.each(fixtureNames)("T5: each file of %s stays inside both of its parents", async (name) => {
	const { layout } = await open(name);
	const owned = layout.files.filter(({ state }) => state === "single");
	const regionsOf = new Map(layout.regions.map((region) => [region.id, region]));
	expect(owned.length).toBeGreaterThan(0);
	const parents = owned.flatMap(({ position, systemIds, subsystemIds }) =>
		[...systemIds, ...subsystemIds].map((id) => ({ position, id })),
	);
	expect(parents).toHaveLength(owned.length * 2);

	const outside: Array<string> = [];
	for (const { position, id } of parents) {
		const outline = outlineOf(regionsOf.get(id)?.border ?? new Float32Array());
		if (!isInside(outline, { x: position.x, y: position.z })) {
			outside.push(id);
		}
	}
	for (const pitch of [5, 30, 89]) {
		for (let turn = 0; turn < 8; turn += 1) {
			const view = { ...initialView(layout), pitch: radians(pitch), yaw: (turn * Math.PI) / 4 };
			const projection = projectionOf(layout, view, desktop);
			const outlines = new Map(
				layout.regions.map((region) => [region.id, projection.border(region)]),
			);
			for (const { position, id } of parents) {
				if (!isInside(outlines.get(id) ?? [], projection.point(position))) {
					outside.push(`${id} at ${pitch}° and turn ${turn}`);
				}
			}
		}
	}
	expect(outside).toEqual([]);
});

test.each(fixtureNames)("T13: each summit of %s has one changed file", async (name) => {
	const { regions, files, field } = (await open(name)).layout;
	const touched = regions.filter(({ kind, state }) => kind === "subsystem" && state === "touched");
	expect(touched.length).toBeGreaterThan(0);

	for (const { id, border, height } of touched) {
		const outline = outlineOf(border);
		const inside: Array<number> = [];
		for (let z = 0; z < field.rows; z += 1) {
			for (let x = 0; x < field.columns; x += 1) {
				if (isInside(outline, { x, y: z })) {
					inside.push(field.heights[z * field.columns + x] ?? 0);
				}
			}
		}
		const highest = inside.reduce((most, value) => Math.max(most, value), 0);
		const own = files.filter(({ subsystemIds }) => subsystemIds.includes(id));
		expect(height).toBe(highest);
		expect(inside.filter((value) => value === highest)).toHaveLength(1);
		expect(own.filter(({ position }) => position.y === highest)).toHaveLength(1);
		expect(own.every(({ position }) => position.y <= highest)).toBe(true);
	}
});

test("the summits of pr-482 are its most connected files", async () => {
	const { layout } = await open("pr-482");
	const summits = layout.regions
		.filter(({ kind, state }) => kind === "subsystem" && state === "touched")
		.map(
			({ anchor }) =>
				layout.files.find(({ position }) => position.x === anchor.x && position.z === anchor.z)
					?.fileId,
		);

	expect(summits.sort()).toEqual([
		"file_database",
		"file_executor",
		"file_history",
		"file_metrics",
		"file_notify",
		"file_pending",
		"file_retry_settings",
		"file_workflows",
	]);
});

test("T6: a change of level moves no peak, bump, border or file", async () => {
	const review = await open("pr-482");
	const before = structuredClone(review.layout);
	const borders = levels.map((level) => {
		pointsAt(review.layout, level);
		return pathsIn(drawingOf(review, level), palette.border);
	});

	expect(review.layout).toEqual(before);
	expect(borders[0]).toHaveLength(6 + 21);
	expect(borders[1]).toEqual(borders[0]);
	expect(borders[2]).toEqual(borders[0]);
});

test.each(levels)(
	"T4: each %s edge stays on its peaks through orbit, zoom and pan",
	async (level) => {
		const review = await open("pr-482");
		const { layout, reviewEdges } = review;
		const { edges } = edgesAt(layout, reviewEdges, level);
		const first = structuredClone(edges);
		const places = new Map(pointsAt(layout, level).map(({ id, position }) => [id, position]));
		const start = initialView(layout);
		const orbited = orbit(start, { yaw: 2.1, pitch: -0.4 });
		const zoomed = zoomAt(layout, orbited, desktop, 3.3, { x: 300, y: 200 });
		const panned = pan(layout, zoomed, desktop, { x: -210, y: 95 });
		expect(edges.length).toBeGreaterThan(0);

		for (const view of [start, orbited, zoomed, panned]) {
			const projection = projectionOf(layout, view, desktop);
			const calls = drawingOf(review, level, view);
			const curves = calls.flatMap((call, index) =>
				call.name === "bezierCurveTo" ? [{ from: calls[index - 1]?.args, to: call.args }] : [],
			);
			expect(curves).toHaveLength(edges.length);
			for (const [index, { source, target }] of edges.entries()) {
				const from = places.get(source.id);
				const to = places.get(target.id);
				const curve = curves[index];
				if (from === undefined || to === undefined || curve === undefined) {
					throw new Error(`${source.id} to ${target.id} has an end that no point marks.`);
				}
				expectAt(
					projection.point(from),
					curve.from?.[0] ?? Number.NaN,
					curve.from?.[1] ?? Number.NaN,
				);
				expectAt(projection.point(to), curve.to[4] ?? Number.NaN, curve.to[5] ?? Number.NaN);
			}
			expect(edgesAt(layout, reviewEdges, level).edges).toEqual(first);
		}
	},
);

test.each([
	["system", "sys_core", "sys_data"],
	["subsystem", "sub_execution", "sub_storage"],
	["file", "file_scheduler", "file_database"],
] as const)("Scheduler to database: readable at %s level", async (level, source, target) => {
	const { layout, reviewEdges } = await open("pr-482");
	const { edges } = edgesAt(layout, reviewEdges, level);
	const holding = edges.filter(({ pairs }) =>
		pairs.some(
			(pair) => pair.sourceFileId === "file_scheduler" && pair.targetFileId === "file_database",
		),
	);

	expect(holding).toMatchObject([{ source: { id: source }, target: { id: target } }]);
	expect(edges.some((edge) => edge.source.id === target && edge.target.id === source)).toBe(false);
});

test("Scheduler to database: one connection holds the pair at every zoom, in and out", async () => {
	const { layout, reviewEdges } = await open("pr-482");
	const steps = 60;
	const inward = Array.from(
		{ length: steps + 1 },
		(_, step) => MIN_ZOOM * (MAX_ZOOM / MIN_ZOOM) ** (step / steps),
	);
	for (const size of [desktop, phone]) {
		const seen = new Set<Level>();
		let level: Level | undefined;
		for (const zoom of [...inward, ...[...inward].reverse()]) {
			level = levelAt(layout, { ...initialView(layout), zoom }, size, level);
			seen.add(level);
			const holding = edgesAt(layout, reviewEdges, level).edges.filter(({ pairs }) =>
				pairs.some(({ edgeId }) => edgeId === "edge_scheduler_database"),
			);
			expect(holding, `zoom ${zoom}`).toHaveLength(1);
			expect(holding[0]?.source).not.toEqual(holding[0]?.target);
		}
		expect([...seen].sort()).toEqual([...levels].sort());
	}
});

test("C4: every area of pr-482 is centered at its level, and fits with its connections", async () => {
	const { layout, reviewEdges } = await open("pr-482");
	const margin = 48;
	const start = orbit(initialView(layout), { yaw: 0.7, pitch: 0.2 });
	expect(layout.regions).toHaveLength(27);
	let connected = 0;
	for (const { id, kind, anchor, state } of layout.regions) {
		for (const size of [desktop, phone]) {
			const centered = frameArea(layout, start, size, id);
			expect(centered, id).not.toEqual(start);
			expect(centered).toMatchObject({ yaw: start.yaw, pitch: start.pitch });
			expect(levelAt(layout, centered, size)).toBe(kind);
			if (kind === "subsystem") {
				expectAt(
					projectionOf(layout, centered, size).point(anchor),
					size.width / 2,
					size.height / 2,
				);
			}

			const fitted = fitArea(layout, start, size, reviewEdges, id, margin);
			expect(fitted, id).not.toEqual(start);
			const curves = edgesAt(layout, reviewEdges, kind)
				.edges.filter(({ source, target }) => source.id === id || target.id === id)
				.flatMap(({ curve }) => curve);
			if (curves.length === 0) {
				expect(fitted).toEqual(centered);
				continue;
			}
			connected += 1;
			expect(state).not.toBe("empty");
			const { point } = projectionOf(layout, fitted, size);
			for (const { x, y } of curves.map(point)) {
				expect(x).toBeGreaterThan(margin - 0.5);
				expect(x).toBeLessThan(size.width - margin + 0.5);
				expect(y).toBeGreaterThan(margin - 0.5);
				expect(y).toBeLessThan(size.height - margin + 0.5);
			}
		}
	}
	// All 6 systems and all 8 touched subsystems, at both sizes.
	expect(connected).toBe(2 * (6 + 8));
});

test("an area the map doesn't have, or an empty viewport, leaves the view as it is", async () => {
	const { layout, reviewEdges } = await open("pr-482");
	const view = initialView(layout);
	const empty = { width: 0, height: 0, pixelRatio: 1 };
	expect(frameArea(layout, view, desktop, "sub_x")).toBe(view);
	expect(fitArea(layout, view, desktop, reviewEdges, "sub_x", 0)).toBe(view);
	expect(frameArea(layout, view, empty, "sub_cache")).toBe(view);
	expect(fitArea(layout, view, empty, reviewEdges, "sub_execution", 0)).toBe(view);
	expect(filesInArea(layout, "sub_x")).toEqual(new Set());
});

test.each([
	["pr-482", "file_scheduler"],
	["scale/anchors", undefined],
] as const)("T17: the active file of %s is centered after orbit and resize", async (name, id) => {
	const { layout } = await open(name);
	const fileIds = id === undefined ? layout.files.map(({ fileId }) => fileId) : [id];
	for (const fileId of fileIds) {
		let view = orbit(initialView(layout), { yaw: 1.2, pitch: -0.3 });
		view = frame(layout, view, desktop, fileId, "file");
		for (const size of [desktop, phone]) {
			view = orbit(view, { yaw: -2.5, pitch: 0.5 });
			view = frame(layout, view, size, fileId, "file");
			const centered = projectionOf(layout, view, size).point(positionOf(layout, fileId));
			expectAt(centered, size.width / 2, size.height / 2);
		}
	}
});

test("T19: every connected file fits with its neighbors at both pitch limits", async () => {
	const { layout, reviewEdges } = await open("pr-482");
	const margin = 40;
	const connected = layout.files.filter(({ fileId }) =>
		reviewEdges.some(
			({ sourceFileId, target }) =>
				sourceFileId === fileId || (target.kind === "file" && target.fileId === fileId),
		),
	);
	expect(connected).toHaveLength(18);

	for (const { fileId, position } of connected) {
		const curves = edgesAt(layout, reviewEdges, "file", fileId)
			.edges.filter(({ source, target }) => source.id === fileId || target.id === fileId)
			.flatMap(({ curve }) => curve);
		expect(curves.length).toBeGreaterThan(0);
		for (const size of [desktop, phone]) {
			for (const pitch of [MIN_PITCH, MAX_PITCH]) {
				const view = fitConnections(
					layout,
					{ ...initialView(layout), pitch },
					size,
					reviewEdges,
					fileId,
					margin,
				);
				expect(view.pitch).toBe(pitch);
				const projection = projectionOf(layout, view, size);
				for (const point of [position, ...curves].map((world) => projection.point(world))) {
					expect(point.x).toBeGreaterThan(margin - 0.5);
					expect(point.x).toBeLessThan(size.width - margin + 0.5);
					expect(point.y).toBeGreaterThan(margin - 0.5);
					expect(point.y).toBeLessThan(size.height - margin + 0.5);
				}
			}
		}
	}
});

test("T20: each level frames the system, the subsystem's summit or the file", async () => {
	const { layout } = await open("pr-482");
	const summitOf = (id: string): WorldPoint | undefined =>
		layout.regions.find((region) => region.id === id)?.anchor;
	// Data Layer has two touched subsystems, Storage and Queries, and the file is no summit.
	const storage = summitOf("sub_storage") ?? { x: 0, y: 0, z: 0 };
	const queries = summitOf("sub_queries") ?? { x: 0, y: 0, z: 0 };
	const targets: Record<Level, WorldPoint> = {
		system: {
			x: (storage.x + queries.x) / 2,
			y: (storage.y + queries.y) / 2,
			z: (storage.z + queries.z) / 2,
		},
		subsystem: storage,
		file: positionOf(layout, "file_migration"),
	};
	let view = initialView(layout);
	for (const size of [desktop, phone]) {
		for (const level of [...levels, ...levels].reverse()) {
			view = pan(layout, orbit(view, { yaw: 0.8, pitch: 0.1 }), size, { x: 90, y: -40 });
			view = fitConnections(layout, view, size, [], "file_notify", 20);
			view = frame(layout, view, size, "file_migration", level);
			const centered = projectionOf(layout, view, size).point(targets[level]);
			expectAt(centered, size.width / 2, size.height / 2);
			for (const before of [undefined, ...levels]) {
				expect(levelAt(layout, view, size, before)).toBe(level);
			}
		}
	}
});

test("T46: a dense family is one point that gives up the selected file", async () => {
	const { input, layout } = await open("scale/patterns");
	const split = (selected?: string) => {
		const points = pointsAt(layout, "file", selected);
		return {
			groups: points.filter(({ kind }) => kind === "group"),
			files: points.filter(({ kind }) => kind === "file"),
			all: points.flatMap(({ fileIds }) => fileIds).sort(),
		};
	};
	const everyFile = input.files.map(({ fileId }) => fileId).sort();
	const ownerOf = new Map(input.files.map(({ fileId, ownerIds }) => [fileId, ownerIds]));
	const before = split();

	expect(before.groups.map(({ fileIds }) => fileIds.length).sort((a, b) => a - b)).toEqual([
		34, 130, 149,
	]);
	expect(before.files).toHaveLength(27);
	expect(before.all).toEqual(everyFile);
	expect(before.all).toHaveLength(340);
	for (const { subsystemId, fileIds } of before.groups) {
		expect(fileIds.every((id) => ownerOf.get(id)?.join() === subsystemId)).toBe(true);
	}

	const [group] = before.groups;
	const member = group?.fileIds[5] ?? "";
	const after = split(member);
	expect(after.files).toHaveLength(28);
	expect(after.all).toEqual(everyFile);
	expect(after.groups.find(({ id }) => id === group?.id)).toEqual({
		...group,
		fileIds: group?.fileIds.filter((id) => id !== member),
	});
	expect(after.files.find(({ id }) => id === member)?.position).toEqual(positionOf(layout, member));
	const places = new Set(layout.files.map(({ position }) => `${position.x} ${position.z}`));
	expect(places.size).toBe(340);
});

test("Worker: it gives scale/patterns the layout of a direct call", async () => {
	const { input, layout } = await open("scale/patterns");
	const worker = createLayoutWorker();
	const other = (await open("pr-482")).input;
	const [patterns, flowkit] = await Promise.all([worker.layout(input), worker.layout(other)]);
	worker.close();

	expect(patterns).toEqual(layout);
	expect(patterns.contours.length).toBeGreaterThan(0);
	expect(flowkit).toEqual(layoutTerrain(other));
});

test("a review the layout refuses rejects by name, and the worker goes on", async () => {
	const { input, layout } = await open("pr-482");
	const worker = createLayoutWorker();

	await expect(worker.layout({ ...input, subsystems: [] })).rejects.toMatchObject({
		name: "InconsistentTopologyError",
		message: expect.stringContaining("sub_storage"),
	});
	await expect(worker.layout(input)).resolves.toEqual(layout);
	worker.close();
});

test("Palette: every color of a drawing is one the caller passed", async () => {
	const review = await open("pr-482");
	const view = frame(review.layout, initialView(review.layout), desktop, "file_scheduler", "file");
	// The recorded review has no edge that its change is known to have touched.
	const changes = ["added", "removed", "evidence-changed"] as const;
	const changed = review.reviewEdges.map((edge, index) => {
		const change = changes[index];
		return change === undefined ? edge : { ...edge, change };
	});
	const calls = [
		...drawingOf({ ...review, reviewEdges: changed }, "file"),
		...drawingOf(review, "file", undefined, "file_scheduler"),
		...drawingOf(review, "file", view, "file_scheduler"),
	];
	const colors = new Set(calls.flatMap(({ color }) => (color === undefined ? [] : [color])));

	expect([...colors].sort()).toEqual(Object.values(palette).sort());
});

test("the selected file's parents, edges and point are drawn active", async () => {
	const review = await open("pr-482");
	const calls = drawingOf(review, "file", undefined, "file_scheduler");
	const activeFills = calls.filter(({ color }) => color === palette.pointActive);

	expect(pathsIn(calls, palette.borderActive)).toHaveLength(2);
	expect(activeFills).toHaveLength(1);
	// The executor imports the scheduler, which imports the database and the pending query.
	expect(curvesIn(calls, palette.edgeActive)).toBe(3);
});

test.each([
	// Execution uses Storage, Queries and Observability, and Routing and Webhooks use it. Storage and
	// Queries are one system, which it uses twice: one of the two may be on the base too.
	["subsystem", "sub_execution", 5],
	["system", "sub_execution", 5],
	["system", "sys_core", 5],
	["subsystem", "sub_cache", 0],
] as const)("at %s level, %s is drawn active with %i connections", async (level, id, count) => {
	const review = await open("pr-482");
	// The area takes the place of the file, so nothing of the file is active.
	const calls = drawingOf(review, level, undefined, "file_history", id);
	const isShown = pointsAt(review.layout, level).some((point) => point.id === id);

	expect(pathsIn(calls, palette.borderActive)).toHaveLength(1);
	expect(calls.filter(({ color }) => color === palette.pointActive)).toHaveLength(isShown ? 1 : 0);
	expect(curvesIn(calls, palette.edgeActive)).toBe(count);
});

test("contours are traced on the ground's plane, in canvas pixels", async () => {
	const review = await open("pr-482");
	const view = initialView(review.layout);
	const { plane, scale } = projectionOf(review.layout, view, desktop);
	const [, whole, tilted] = drawingOf(review, "file", view).filter(
		({ name }) => name === "setTransform",
	);
	const [lowest] = review.layout.contours;

	expect(scale).toBeGreaterThan(2);
	expect(whole?.args).toEqual(plane(lowest?.height ?? 0).map((value) => value * 2));
	expect(tilted?.args).toEqual([2, 0, 0, 2, 0, 0]);
});

test("minor contours fade with the scale, and empty subsystems are dim", async () => {
	const review = await open("pr-482");
	const alphasOf = (color: string, zoom: number): Set<number | undefined> => {
		const calls = drawingOf(review, "subsystem", { ...initialView(review.layout), zoom });
		return new Set(calls.flatMap((call) => (call.color === color ? [call.alpha] : [])));
	};
	const [far, middle, near] = [0.32, 1, 6].map((zoom) => alphasOf(palette.contour, zoom));

	expect([...(far ?? [])]).toEqual([]);
	expect([...(middle ?? [])][0]).toBeGreaterThan(0);
	expect([...(middle ?? [])][0]).toBeLessThan(1);
	expect([...(near ?? [])]).toEqual([1]);
	for (const zoom of [0.32, 6]) {
		expect([...alphasOf(palette.contourMajor, zoom)]).toEqual([1]);
	}
	expect([...alphasOf(palette.point, 1)].sort()).toEqual([0.4, 1]);
});

test("the selected file's edges are drawn over the others, and wider", async () => {
	const calls = drawingOf(await open("pr-482"), "file", undefined, "file_scheduler");
	const strokes = calls.filter(({ name }) => name === "stroke");
	const other = strokes.findIndex(({ color }) => color === palette.edge);
	const active = strokes.findIndex(({ color }) => color === palette.edgeActive);

	expect(other).toBeGreaterThan(-1);
	expect(active).toBeGreaterThan(other);
	expect(strokes[active]?.lineWidth).toBeGreaterThan(strokes[other]?.lineWidth ?? Infinity);
	expect(strokes[active]?.alpha).toBeGreaterThan(strokes[other]?.alpha ?? Infinity);
});

test("a group's point is larger than a file's", async () => {
	const review = await open("scale/patterns");
	const points = pointsAt(review.layout, "file");
	const radii = drawingOf(review, "file").flatMap(({ name, args }) =>
		name === "arc" ? [args[2] ?? 0] : [],
	);
	const radiiOf = (kind: string): Array<number> =>
		radii.filter((_, index) => points[index]?.kind === kind);

	expect(radiiOf("file")).toHaveLength(27);
	expect(radiiOf("group")).toHaveLength(3);
	expect(Math.min(...radiiOf("group"))).toBeGreaterThan(Math.max(...radiiOf("file")));
});

test.each([
	["left", { x: -3000, y: 0 }],
	["right", { x: 3000, y: 0 }],
	["top", { x: 0, y: -3000 }],
	["bottom", { x: 0, y: 3000 }],
])("no ring past the %s of the viewport is traced", async (_, by) => {
	const review = await open("pr-482");
	const away = pan(review.layout, initialView(review.layout), desktop, by);

	expect(pathsIn(drawingOf(review, "file", away), palette.contourMajor)).toEqual([]);
});

test("a ring outside the viewport is not drawn", async () => {
	const review = await open("pr-482");
	const contourPoints = (view: View): number =>
		pathsIn(drawingOf(review, "file", view), palette.contourMajor).flat().length;
	const whole = initialView(review.layout);
	const close = frame(review.layout, whole, desktop, "file_notify", "file");

	expect(contourPoints(close)).toBeGreaterThan(0);
	expect(contourPoints(close)).toBeLessThan(contourPoints(whole) / 2);
});

test("an empty viewport draws nothing", async () => {
	const { layout, reviewEdges } = await open("pr-482");
	const { context, calls } = recorder();
	const edges = edgesAt(layout, reviewEdges, "file");
	const viewport = { width: 0, height: 800, pixelRatio: 2 };
	draw(context, { layout, view: initialView(layout), viewport, level: "file", edges, palette });

	expect(calls).toEqual([]);
});

test("At rest: one drawing makes no later call", async () => {
	const review = await open("pr-482");
	vi.useFakeTimers();
	const frames = vi.fn<(callback: () => void) => number>();
	vi.stubGlobal("requestAnimationFrame", frames);
	const calls = drawingOf(review, "file");
	const drawn = calls.length;
	expect(drawn).toBeGreaterThan(0);
	expect(vi.getTimerCount()).toBe(0);
	await vi.advanceTimersByTimeAsync(5000);
	vi.unstubAllGlobals();

	expect(calls.length - drawn).toBe(0);
	expect(frames).not.toHaveBeenCalled();
});

test("every line and shape is a path of its own, on the canvas's own pixels", async () => {
	const review = await open("pr-482");
	const calls = drawingOf(review, "file", undefined, "file_scheduler");
	const paints = calls.filter(({ color }) => color !== undefined);
	const background = calls.find(({ name }) => name === "fillRect");

	expect(calls.find(({ name }) => name === "setTransform")?.args).toEqual([2, 0, 0, 2, 0, 0]);
	expect(background).toMatchObject({ args: [0, 0, 1280, 800], alpha: 1 });
	// All but the background paint a path that began after the last paint.
	const order = calls.flatMap(({ name }) =>
		name === "beginPath" ? ["begin"] : name === "stroke" || name === "fill" ? ["paint"] : [],
	);
	expect(order).toEqual(paints.slice(1).flatMap(() => ["begin", "paint"]));
	for (const { alpha = 0, lineWidth = 0 } of paints) {
		expect(alpha).toBeGreaterThan(0);
		expect(alpha).toBeLessThanOrEqual(1);
		expect(lineWidth).toBeGreaterThan(0);
	}
	for (const { lineWidth } of calls.filter(({ name }) => name === "stroke")) {
		expect(lineWidth).toBeLessThan(10);
	}
	// A subsystem's ground shows through its system's, and both show the background.
	const grounds = paints.filter(({ color }) => color === palette.fill);
	expect(grounds).toHaveLength(review.layout.regions.length);
	expect(grounds.every(({ alpha = 1 }) => alpha < 0.5)).toBe(true);
	for (const { args } of calls.filter(({ name }) => name === "arc")) {
		expect(args[2]).toBeGreaterThan(0);
		expect(args.slice(3)).toEqual([0, 2 * Math.PI]);
	}
});

test("each border is stroked along its region's outline, by what the region is", async () => {
	const review = await open("pr-482");
	const { layout } = review;
	const view = initialView(layout);
	const projection = projectionOf(layout, view, desktop);
	const calls = drawingOf(review, "file", view);
	const strokes = calls.flatMap((call, index) =>
		call.name === "stroke" && call.color === palette.border ? [{ ...call, index }] : [],
	);
	expect(strokes).toHaveLength(layout.regions.length);

	const widths = { system: new Set<number>(), subsystem: new Set<number>() };
	const alphas = { touched: new Set<number>(), empty: new Set<number>() };
	for (const [index, region] of layout.regions.entries()) {
		const stroke = strokes[index];
		const outline = projection.border(region);
		// The context's settings aren't calls, so a path is the calls right before its stroke.
		const path = calls.slice((stroke?.index ?? 0) - outline.length - 2, stroke?.index);
		expect(path.map(({ name }) => name)).toEqual([
			"beginPath",
			"moveTo",
			...outline.slice(1).map(() => "lineTo"),
			"closePath",
		]);
		expect(path.slice(1, -1).map(({ args }) => args)).toEqual(outline.map(({ x, y }) => [x, y]));
		widths[region.kind].add(stroke?.lineWidth ?? 0);
		alphas[region.state].add(stroke?.alpha ?? 0);
	}
	expect(widths.system.size + widths.subsystem.size).toBe(2);
	expect(Math.min(...widths.system)).toBeGreaterThan(Math.max(...widths.subsystem));
	expect([...alphas.touched]).toEqual([1]);
	expect(Math.max(...alphas.empty)).toBeLessThan(1);
});

test("each contour is traced through every point of its rings", async () => {
	const review = await open("pr-482");
	const major = review.layout.contours.filter((contour) => contour.major);
	const paths = pathsIn(drawingOf(review, "file"), palette.contourMajor);
	const closed = drawingOf(review, "file").filter(({ name }) => name === "closePath");
	const rings = review.layout.contours.flatMap((contour) => contour.rings);

	expect(paths.map((path) => path.flat())).toEqual(
		major.map((contour) => contour.rings.flatMap(({ points }) => [...points])),
	);
	const arrows = edgesAt(review.layout, review.reviewEdges, "file").edges;
	// Each region closes a path for its fill and one for its border, and each connection its arrow's.
	expect(closed).toHaveLength(rings.length + 2 * review.layout.regions.length + arrows.length);
});

test("a point with no changed file is dim, and every other one is bright", async () => {
	const review = await open("pr-482");
	const points = pointsAt(review.layout, "subsystem");
	const alphas = drawingOf(review, "subsystem").flatMap(({ name, color, alpha }) =>
		name === "fill" && color === palette.point ? [alpha] : [],
	);

	expect(alphas).toHaveLength(points.length);
	for (const [index, { fileIds }] of points.entries()) {
		expect(alphas[index] === 1).toBe(fileIds.length > 0);
	}
});
