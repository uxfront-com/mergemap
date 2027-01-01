import { beforeEach, expect, test, vi } from "vitest";

import {
	coverageLine,
	dependenciesNote,
	fileCoverage,
	rootCoverages,
	undrawnNote,
} from "../apps/web/app/review/coverage";
import { impactOf } from "../apps/web/app/review/impact";
import { connectionText, fileNames, undrawnConnections } from "../apps/web/app/review/map-text";
import { edgesByShown, testFiles } from "../apps/web/app/review/test-files";
import { madeUpReview } from "../apps/web/app/review/test-support";
import type { DependencyEdge, SnapshotManifest } from "../packages/contracts/src/index";
import { useHome } from "../packages/git/src/test-support";
import { aggregateEdges, changedEdges, UNCHANGED_LIMIT } from "../packages/graph/src/index";
import type { EdgeChange, ReviewEdge } from "../packages/graph/src/index";
import { openFixture } from "../packages/replay/src/index";
import type { FixtureName } from "../packages/replay/src/index";
import { isTestPath } from "../packages/review/src/index";
import {
	draw,
	edgesAt,
	initialView,
	layoutTerrain,
	levelAt,
	MAX_ZOOM,
	MIN_ZOOM,
	orbit,
	pan,
	pointsAt,
	projectionOf,
	visibleOwner,
	zoomAt,
} from "../packages/terrain/src/index";
import type {
	Level,
	ScreenPoint,
	TerrainEdge,
	TerrainLayout,
	View,
	Viewport,
} from "../packages/terrain/src/index";
import { edge, isInside, palette, recorder } from "../packages/terrain/src/test-support";
import type { Call } from "../packages/terrain/src/test-support";
import { buildTime, snapshotOf } from "./engine";

// What the map, its lists and Overview say of a graph that the real engine read. A number is the
// criterion's, and the browser's share of them is in `e2e/live-graph.spec.ts`.

beforeEach(() => void useHome());
vi.setConfig({ testTimeout: buildTime });

const levels: Array<Level> = ["system", "subsystem", "file"];
const desktop: Viewport = { width: 1280, height: 800, pixelRatio: 2 };

const recorded = async (name: FixtureName): Promise<SnapshotManifest> =>
	(await openFixture(name)).review.manifest;

function idOf({ files, unchangedFiles }: SnapshotManifest, path: string): string {
	const file =
		files.find(({ oldPath, newPath }) => newPath === path || oldPath === path) ??
		unchangedFiles.find((unchanged) => unchanged.path === path);
	if (file === undefined) {
		throw new Error(`The review has no file ${path}.`);
	}
	return file.fileId;
}

/** Each connection of a review as the page words it. */
function sentencesOf(manifest: SnapshotManifest): Array<string> {
	const names = fileNames(manifest);
	return changedEdges(manifest).map((it) =>
		connectionText(
			it,
			names.get(it.sourceFileId) ?? "",
			it.target.kind === "file" ? (names.get(it.target.fileId) ?? "") : it.target.reference,
			it.target.kind === "file",
		),
	);
}

const owners = (manifest: SnapshotManifest) => {
	const { files, unchangedFiles } = layoutTerrain(manifest);
	return { files: [...files, ...unchangedFiles] };
};

const twoFolders = {
	"lib/kept.ts": "export const kept = 1;\n",
	"lib/gone.ts": "export const gone = 1;\n",
	"lib/fresh.ts": "export const fresh = 1;\n",
};

test("C1 an import added, one removed and one kept say so at each level", async () => {
	const { manifest } = await snapshotOf(
		{ ...twoFolders, "app/a.ts": 'import "../lib/kept";\nimport "../lib/gone";\n' },
		{ ...twoFolders, "app/a.ts": 'import "../lib/kept";\nimport "../lib/fresh";\n' },
	);
	for (const level of levels) {
		const { edges } = aggregateEdges(changedEdges(manifest), owners(manifest), level);
		const changes = edges.map(({ change, pairs }) => [change, pairs[0]?.targetFileId]).sort();
		expect(changes, level).toEqual([
			["added", idOf(manifest, "lib/fresh.ts")],
			["kept", idOf(manifest, "lib/kept.ts")],
			["removed", idOf(manifest, "lib/gone.ts")],
		]);
	}
});

const target = (fileId: string) => ({ kind: "file" as const, fileId });

test("C2 edges that differ in anything a reader sees are never one, and each is listed once", async () => {
	const manifest = await recorded("pr-482");
	const [from, to] = ["file_scheduler", "file_database"];
	const pairs: Array<[string, Partial<ReviewEdge>]> = [
		["direction", { sourceFileId: to, target: target(from) }],
		["kind", { kind: "calls" }],
		["status", { status: "candidate" }],
		["change", { change: "added" }],
	];
	for (const [difference, fields] of pairs) {
		const two = [edge(from, to, { id: "one" }), edge(from, to, { id: "two", ...fields })];
		for (const level of levels) {
			const { edges } = aggregateEdges(two, owners(manifest), level);
			expect(edges.map((it) => it.pairs.map(({ edgeId }) => edgeId)).sort(), difference).toEqual([
				["one"],
				["two"],
			]);
		}
	}

	const layout = layoutTerrain(manifest);
	const everyEdge = [
		...changedEdges(manifest),
		edge("file_executor", "missing", {
			id: "lost",
			target: { kind: "unresolved", reference: "./missing" },
			status: "unresolved",
		}),
		edge("file_executor", "file_unknown", { id: "adrift" }),
	];
	const names = fileNames(manifest);
	for (const hidden of [new Set<string>(), testFiles(manifest)]) {
		const { shown, hidden: left } = edgesByShown(everyEdge, hidden);
		expect(left.length > 0).toBe(hidden.size > 0);
		for (const level of levels) {
			const result = edgesAt(layout, shown, level);
			const listed = [
				...result.edges.flatMap((it) => it.pairs.map(({ edgeId }) => edgeId)),
				...undrawnConnections(result, names, left).flatMap(({ connections }) =>
					connections.map(({ id }) => id),
				),
			];
			expect(listed.sort(), level).toEqual(everyEdge.map(({ id }) => id).sort());
		}
	}
});

test("C3 an edge whose status moved reads as changed evidence, on any side", async () => {
	const manifest = await recorded("pr-482");
	const [given] = manifest.edges;
	const sides = [["old", "new"], ["old"], ["new"], []] as const;
	const edges = sides.map((on, index): DependencyEdge => ({
		...given!,
		id: `edge_${index}`,
		oldStatus: "candidate",
		status: "resolved",
		anchors: on.map((side) => ({
			comparisonId: manifest.comparison.id,
			fileId: given!.sourceFileId,
			blob: "1".repeat(40),
			state: "current",
			target: { kind: "lines", side, startLine: 1, endLine: 1, contextDigest: "0".repeat(64) },
		})),
	}));
	const changed = { ...manifest, edges };
	expect(changedEdges(changed).map(({ change }) => change)).toEqual(
		sides.map(() => "evidence-changed"),
	);
	for (const sentence of sentencesOf(changed)) {
		expect(sentence).toMatch(/\(evidence changed\)$/);
	}
});

test("C4 a package that left the repository is unknown on the head, and never removed", async () => {
	const root = {
		"package.json": '{ "name": "root", "private": true, "workspaces": ["packages/*"] }',
	};
	const a = { "packages/a/a.ts": 'import { b } from "b";\nb();\n' };
	const { manifest } = await snapshotOf(
		{
			...root,
			...a,
			"packages/a/package.json": '{ "name": "a", "dependencies": { "b": "workspace:*" } }',
			"packages/b/package.json": '{ "name": "b", "main": "./index.ts" }',
			"packages/b/index.ts": "export const b = () => 1;\n",
		},
		{
			...root,
			...a,
			"packages/a/package.json": '{ "name": "a", "dependencies": { "b": "^1.0.0" } }',
		},
	);
	const words = "unknown on the head";
	const [lost] = changedEdges(manifest);
	expect(changedEdges(manifest)).toHaveLength(1);
	expect(lost).toMatchObject({ change: "head-unknown", target: { kind: "file" } });
	expect(sentencesOf(manifest)).toEqual([`a.ts imports index.ts (${words})`]);

	const layout = layoutTerrain(manifest);
	const inOne = undrawnConnections(
		{ ...edgesAt(layout, [], "file"), unresolved: changedEdges(manifest) },
		fileNames(manifest),
	);
	expect(inOne[0]?.connections[0]?.sentence).toContain(`(${words})`);

	const review = { ...madeUpReview(), manifest, full: manifest };
	const impact = impactOf(review, {
		kind: "file",
		id: idOf(manifest, "packages/a/a.ts"),
		name: "a.ts",
	});
	const said = impact.dependencies.flatMap(({ connections }) =>
		connections.map(({ sentence }) => sentence),
	);
	expect(said).toEqual([`a.ts imports index.ts (${words})`]);
});

test("C5 an edge the base may have had unseen is called neither added nor new", async () => {
	const b = { "b.ts": "export const b = 1;\n" };
	const broken = await snapshotOf(
		{ ...b, "a.ts": 'import "./b";\nfunction (((\n' },
		{ ...b, "a.ts": 'const a = 1;\nimport "./b";\n' },
	);
	// The base's import is read, or it isn't. Either way nothing says that the change added it.
	const alone = await snapshotOf(
		{ ...b, "a.ts": "function (((\n" },
		{ ...b, "a.ts": 'import "./b";\n' },
	);
	const alias = '{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }';
	const config = await snapshotOf(
		{ ...b, "a.ts": "export {};\n", "tsconfig.json": alias },
		{ ...b, "a.ts": 'import "@/b";\n', "tsconfig.json": "{ ((" },
	);
	expect(changedEdges(alone.manifest).map(({ change }) => change)).toEqual(["base-unknown"]);
	expect(changedEdges(config.manifest).map(({ change }) => change)).toEqual(["base-unknown"]);
	for (const { manifest } of [broken, alone, config]) {
		expect(sentencesOf(manifest)).toHaveLength(1);
		expect(sentencesOf(manifest)[0]).not.toMatch(/added|new/);
	}
	expect(sentencesOf(alone.manifest)).toEqual(["a.ts imports b.ts (may be on the base too)"]);
});

const changesOf = (manifest: SnapshotManifest, change: EdgeChange) =>
	changedEdges(manifest).filter((it) => it.change === change);

test("C6 the edges of a recorded review, which name no side, are neither added nor removed", async () => {
	const flowkit = await recorded("pr-482");
	expect(flowkit.edges).toHaveLength(19);
	expect(changesOf(flowkit, "unstated")).toHaveLength(18);
	expect(changesOf(flowkit, "base-unknown").map(({ id }) => id)).toEqual([
		"edge_scheduler_database",
	]);
	const anchors = await recorded("scale/anchors");
	expect(anchors.edges).toHaveLength(8);
	expect(changesOf(anchors, "unstated")).toHaveLength(8);
	for (const sentence of [flowkit, anchors].flatMap(sentencesOf)) {
		expect(sentence).not.toMatch(/added|removed/);
	}
});

/** What a drawing of some edges calls. */
function drawingOf(
	layout: TerrainLayout,
	edges: Array<ReviewEdge>,
	level: Level,
	view: View = initialView(layout),
	hiddenFileIds: ReadonlySet<string> = new Set(),
): Array<Call> {
	const { context, calls } = recorder();
	const viewport = desktop;
	const drawn = edgesAt(layout, edges, level);
	draw(context, { layout, view, viewport, level, edges: drawn, palette, hiddenFileIds });
	return calls;
}

type Path = Array<Call>;

/** The calls of each path that ends in a paint of one of some colors. */
function pathsOf(calls: Array<Call>, paint: "fill" | "stroke", colors: Array<string>): Array<Path> {
	const paths: Array<Path> = [];
	let path: Path = [];
	for (const call of calls) {
		if (call.name === "beginPath") {
			path = [];
		} else if (call.name === paint && colors.includes(call.color ?? "")) {
			paths.push([...path, call]);
		} else {
			path.push(call);
		}
	}
	return paths;
}

const edgeColors = [
	palette.edge,
	palette.edgeActive,
	palette.edgeAdded,
	palette.edgeRemoved,
	palette.edgeEvidence,
];

const pointOf = ({ args }: Call): ScreenPoint => ({ x: args[0] ?? 0, y: args[1] ?? 0 });
const apart = (a: ScreenPoint, b: ScreenPoint): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Each arrow of a drawing: its tip, then the two corners of its base. */
function arrowsOf(calls: Array<Call>): Array<[ScreenPoint, ScreenPoint, ScreenPoint]> {
	return pathsOf(calls, "fill", edgeColors).flatMap((path) =>
		path.flatMap(({ name }, index) =>
			name === "closePath"
				? [
						[pointOf(path[index - 3]!), pointOf(path[index - 2]!), pointOf(path[index - 1]!)] as [
							ScreenPoint,
							ScreenPoint,
							ScreenPoint,
						],
					]
				: [],
		),
	);
}

/** Each curve of a drawing: where it starts, its last control point, and where it ends. */
const curvesOf = (calls: Array<Call>) =>
	calls.flatMap(({ name, args: [, , x = 0, y = 0, endX = 0, endY = 0] }, index) =>
		name === "bezierCurveTo"
			? [{ from: pointOf(calls[index - 1]!), last: { x, y }, to: { x: endX, y: endY } }]
			: [],
	);

test("C7 each connection has an arrow at its target, at every level and from every side", async () => {
	const manifest = await recorded("pr-482");
	const layout = layoutTerrain(manifest);
	const edges = changedEdges(manifest);
	const start = initialView(layout);
	const turned = orbit(start, { yaw: 2.1, pitch: -0.4 });
	const zoomed = zoomAt(layout, turned, desktop, 3.3, { x: 300, y: 200 });
	// Far enough out that the shortest curves are a few pixels long.
	const far = { ...start, zoom: MIN_ZOOM };
	const views = [start, turned, zoomed, pan(layout, zoomed, desktop, { x: -210, y: 95 }), far];
	let shortest = Number.POSITIVE_INFINITY;
	for (const level of levels) {
		for (const view of views) {
			const calls = drawingOf(layout, edges, level, view);
			const curves = curvesOf(calls);
			const arrows = arrowsOf(calls);
			expect(curves.length).toBeGreaterThan(0);
			expect(arrows).toHaveLength(curves.length);
			for (const [index, { from, last, to }] of curves.entries()) {
				const [tip, left, right] = arrows[index]!;
				const back = { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 };
				expect(apart(tip, to)).toBeLessThan(apart(back, to));
				// It lies along the end of its curve, whichever side that comes in from.
				const side = (back.x - to.x) * (last.y - to.y) - (back.y - to.y) * (last.x - to.x);
				const along = (back.x - to.x) * (last.x - to.x) + (back.y - to.y) * (last.y - to.y);
				expect(side / apart(last, to)).toBeCloseTo(0, 6);
				expect(along).toBeGreaterThan(0);
				expect(apart(tip, back)).toBeGreaterThanOrEqual(4 - 1e-6);
				shortest = Math.min(shortest, apart(from, to));
			}
		}
	}
	expect(shortest).toBeLessThan(10);
});

test("C7 an arrow's tip is on the rim of the point it ends at, which would cover it", async () => {
	const patterns = await recorded("scale/patterns");
	const layout = layoutTerrain(patterns);
	const [group] = layout.groups;
	const [alone] = layout.files.filter(
		({ fileId }) => !layout.groups.some(({ fileIds }) => fileIds.includes(fileId)),
	);
	const [inGroup, onItsOwn] = [group!.fileIds[0]!, alone!.fileId];
	for (const [source, end, radius] of [
		[inGroup, onItsOwn, 3],
		[onItsOwn, inGroup, 6],
	] as const) {
		const calls = drawingOf(layout, [edge(source, end)], "file");
		const [[tip] = []] = arrowsOf(calls);
		const [{ to } = {}] = curvesOf(calls);
		const dot = calls.find(
			({ name, args }) => name === "arc" && apart(to!, pointOf({ name, args })) < 1e-6,
		);
		expect(dot?.args[2]).toBe(radius);
		expect(apart(tip!, to!)).toBeCloseTo(radius, 6);
	}
});

test("C7 an arrow between two files at one place on screen still has a direction", async () => {
	const layout = layoutTerrain(await recorded("pr-482"));
	const { position } = layout.files.find(({ fileId }) => fileId === "file_database")!;
	// Two files at the very same place have no curve, so these stand a hair apart.
	const beside = { ...position, x: position.x + 1e-5 };
	const files = layout.files.map((file) =>
		file.fileId === "file_scheduler" ? { ...file, position: beside } : file,
	);
	const calls = drawingOf({ ...layout, files }, [edge("file_scheduler", "file_database")], "file");
	const [[tip, left, right] = []] = arrowsOf(calls);
	expect(apart(tip!, left!)).toBeGreaterThan(4);
	expect(apart(tip!, right!)).toBeGreaterThan(4);
	expect(apart(left!, right!)).toBeGreaterThan(3);
});

test("C8 connections between the same places that differ have curves that stand apart", async () => {
	const manifest = await recorded("pr-482");
	const layout = layoutTerrain(manifest);
	const { point } = projectionOf(layout, initialView(layout), desktop);
	const lengthOf = ({ curve: [from, , , to] }: TerrainEdge) => apart(point(from), point(to));
	const [longest] = edgesAt(layout, changedEdges(manifest), "file").edges.sort(
		(a, b) => lengthOf(b) - lengthOf(a),
	);
	const looks: Array<Partial<ReviewEdge>> = [
		{},
		{ kind: "calls" },
		{ status: "candidate" },
		{ change: "added" },
		{ change: "removed" },
		{ change: "evidence-changed" },
	];
	const between = (some: typeof looks) =>
		edgesAt(
			layout,
			some.map((fields, index) =>
				edge(longest!.source.id, longest!.target.id, { ...fields, id: `edge_${index}` }),
			),
			"file",
		).edges;
	const twos = [
		[0, 1],
		[0, 2],
		[0, 3],
		[3, 4],
	].map((pair) => pair.map((at) => looks[at] ?? {}));
	for (const some of [...twos, looks]) {
		const middles = between(some).map(({ curve }) => {
			const [from, first, second, to] = curve.map(point);
			const at = (axis: "x" | "y") =>
				(from![axis] + 3 * first![axis] + 3 * second![axis] + to![axis]) / 8;
			return { x: at("x"), y: at("y") };
		});
		expect(middles).toHaveLength(some.length);
		for (const [index, middle] of middles.entries()) {
			for (const other of middles.slice(index + 1)) {
				expect(apart(middle, other)).toBeGreaterThanOrEqual(4);
			}
		}
	}
});

test("C9 an unconfirmed connection is dashed, and each change has a mark of its own shape", async () => {
	const layout = layoutTerrain(await recorded("pr-482"));
	const strokesOf = (fields: Partial<ReviewEdge>) => {
		const calls = drawingOf(layout, [edge("file_scheduler", "file_database", fields)], "file");
		const [line, ...marks] = pathsOf(calls, "stroke", edgeColors);
		const shape = marks.flatMap((path) => path.filter(({ args }) => args.length === 2));
		const [origin] = shape.map(pointOf);
		return {
			dash: line?.at(-1)?.dash,
			// The shape alone, wherever it stands.
			shape: shape
				.map(pointOf)
				.map(({ x, y }) => [x - origin!.x, y - origin!.y].map((part) => Math.round(part)))
				.join(" "),
			markDash: marks[0]?.at(-1)?.dash,
		};
	};
	expect(strokesOf({}).dash).toEqual([]);
	for (const status of ["candidate", "unresolved"] as const) {
		expect(strokesOf({ status }).dash).toEqual([6, 5]);
		expect(strokesOf({ status, change: "removed" }).dash).toEqual([6, 5]);
	}
	for (const change of ["kept", "unstated", "head-unknown", "base-unknown"] as const) {
		expect(strokesOf({ change }).shape).toBe("");
	}
	const marks = (["added", "removed", "evidence-changed"] as const).map((change) =>
		strokesOf({ change, status: "candidate" }),
	);
	expect(marks.map(({ shape }) => shape)).not.toContain("");
	expect(new Set(marks.map(({ shape }) => shape)).size).toBe(3);
	// The dashes of the line would break a mark into pieces.
	expect(marks.map(({ markDash }) => markDash)).toEqual([[], [], []]);
	const colorOf = (change: EdgeChange) =>
		pathsOf(
			drawingOf(layout, [edge("file_scheduler", "file_database", { change })], "file"),
			"stroke",
			edgeColors,
		)[0]?.at(-1)?.color;
	expect((["kept", "added", "removed", "evidence-changed"] as const).map(colorOf)).toEqual([
		palette.edge,
		palette.edgeAdded,
		palette.edgeRemoved,
		palette.edgeEvidence,
	]);
});

test("C9 a mark stands on free ground, so its line never runs through it", async () => {
	const layout = layoutTerrain(await recorded("pr-482"));
	const partsOf = (change: EdgeChange) => {
		const calls = drawingOf(layout, [edge("file_scheduler", "file_database", { change })], "file");
		const [line, mark] = pathsOf(calls, "stroke", edgeColors);
		const at = (path: Path | undefined) => calls.indexOf(path!.at(-1)!);
		const grounds = pathsOf(calls, "fill", [palette.background]);
		return { line, mark, grounds, at };
	};
	expect(partsOf("kept").grounds).toEqual([]);
	for (const change of ["added", "removed", "evidence-changed"] as const) {
		const { line, mark, grounds, at } = partsOf(change);
		expect(grounds, change).toHaveLength(1);
		const [ground] = grounds;
		expect(ground?.at(-1)?.alpha).toBe(1);
		// Over the line, and under the mark.
		expect(at(ground)).toBeGreaterThan(at(line));
		expect(at(ground)).toBeLessThan(at(mark));
		const cornersOf = (path: Path | undefined) =>
			path!.filter(({ name }) => name === "moveTo" || name === "lineTo").map(pointOf);
		for (const corner of cornersOf(mark)) {
			expect(isInside(cornersOf(ground), corner), change).toBe(true);
		}
	}
});

test("C9 a line that the change touched is drawn over one it kept, and added comes last", async () => {
	const layout = layoutTerrain(await recorded("pr-482"));
	const edges = (["added", "removed", "evidence-changed", "kept"] as const).map((change) =>
		edge("file_scheduler", "file_database", { change, id: change }),
	);
	const strokes = pathsOf(drawingOf(layout, edges, "file"), "stroke", edgeColors);
	expect([...new Set(strokes.map((path) => path.at(-1)?.color))]).toEqual([
		palette.edge,
		palette.edgeEvidence,
		palette.edgeRemoved,
		palette.edgeAdded,
	]);
});

/** The review of the plan: one changed file, and two that use it, of which one is a test. */
const oneApi = async () => {
	const using = 'import { api } from "../src/api";\napi();\n';
	const kept = { "src/use.ts": using.replace("../src", "."), "tests/api.test.ts": using };
	const { manifest } = await snapshotOf(
		{ ...kept, "src/api.ts": "export const api = () => 1;\n" },
		{ ...kept, "src/api.ts": "export const api = () => 2;\n" },
	);
	return manifest;
};

const drawnIn = (review: SnapshotManifest, hidden: ReadonlySet<string>, level: Level) => {
	const { shown } = edgesByShown(changedEdges(review), hidden);
	return edgesAt(layoutTerrain(review), shown, level).edges.flatMap(({ pairs }) => pairs);
};

test("C10 no test file, no place of tests alone and no connection to a test shows at first", async () => {
	const manifest = await oneApi();
	const layout = layoutTerrain(manifest);
	const namesAt = (level: Level, hidden: ReadonlySet<string>) =>
		pointsAt(layout, level, undefined, hidden).map(
			({ id }) => layout.regions.find((region) => region.id === id)?.name ?? id,
		);
	const tests = testFiles(manifest);
	expect([...tests]).toEqual([idOf(manifest, "tests/api.test.ts")]);
	for (const level of ["system", "subsystem"] as const) {
		expect(namesAt(level, tests)).toEqual(["src"]);
		expect(namesAt(level, new Set()).sort()).toEqual(["src", "tests"]);
	}

	for (const review of [manifest, await recorded("pr-482")]) {
		const hidden = testFiles(review);
		const isTest = ({ sourceFileId, targetFileId }: Record<string, string>) =>
			hidden.has(sourceFileId ?? "") || hidden.has(targetFileId ?? "");
		for (const level of levels) {
			expect(drawnIn(review, hidden, level).some(isTest), level).toBe(false);
			// The one test of the recorded review uses only files of its own place.
			const isDrawn = review === manifest || level === "file";
			expect(drawnIn(review, new Set(), level).some(isTest), level).toBe(isDrawn);
			const points = pointsAt(layoutTerrain(review), level, undefined, hidden);
			expect(points.flatMap(({ fileIds }) => fileIds).some((id) => hidden.has(id))).toBe(false);
		}
	}

	// A dense group keeps its other files, and one of tests alone goes away.
	const dense = await recorded("scale/patterns");
	const terrain = layoutTerrain(dense);
	const [some, whole] = terrain.groups;
	const hidden = new Set([...(some?.fileIds.slice(3) ?? []), ...(whole?.fileIds ?? [])]);
	const points = pointsAt(terrain, "file", undefined, hidden);
	expect(points.find(({ id }) => id === some?.subsystemId)).toMatchObject({
		fileIds: some?.fileIds.slice(0, 3),
		hiddenFileIds: some?.fileIds.slice(3),
	});
	expect(points.some(({ kind, id }) => kind === "group" && id === whole?.subsystemId)).toBe(false);
	expect(points.flatMap(({ fileIds }) => fileIds)).toHaveLength(340 - hidden.size);
});

test("C11 nothing that shows both times stands anywhere else with the tests hidden", async () => {
	for (const manifest of [await recorded("pr-482"), await oneApi()]) {
		const layout = layoutTerrain(manifest);
		const before = structuredClone(layout);
		const hidden = testFiles(manifest);
		for (const level of levels) {
			const placesOf = (files: ReadonlySet<string>) =>
				new Map(
					pointsAt(layout, level, undefined, files).map(({ kind, id, position }) => [
						`${kind} ${id}`,
						position,
					]),
				);
			const all = placesOf(new Set());
			const fewer = placesOf(hidden);
			expect(fewer.size).toBeGreaterThan(0);
			for (const [key, position] of fewer) {
				expect(position, key).toEqual(all.get(key));
			}
		}
		expect(layout).toEqual(before);
	}
});

test("C13 a hidden test's nearest owner on the map is its subsystem, its system or none", async () => {
	const manifest = await recorded("pr-482");
	const layout = layoutTerrain(manifest);
	// Its system has a file in another subsystem too.
	const id = "file_database";
	const { subsystemIds, systemIds } = layout.files.find(({ fileId }) => fileId === id)!;
	const ownedBy = (areaId: string | undefined) =>
		[...layout.files, ...layout.unchangedFiles].flatMap((file) =>
			[...file.systemIds, ...file.subsystemIds].includes(areaId ?? "") ? [file.fileId] : [],
		);
	expect(visibleOwner(layout, id, new Set([id]))).toBe(subsystemIds[0]);
	expect(visibleOwner(layout, id, new Set(ownedBy(subsystemIds[0])))).toBe(systemIds[0]);
	expect(visibleOwner(layout, id, new Set(ownedBy(systemIds[0])))).toBeUndefined();
	expect(visibleOwner(layout, "file_unknown", new Set())).toBeUndefined();
});

test("C13 the dot of a hidden test's owner is drawn as the selected one", async () => {
	const layout = layoutTerrain(await recorded("pr-482"));
	const { context, calls } = recorder();
	const [view, level] = [initialView(layout), "subsystem"] as const;
	draw(context, {
		layout,
		view,
		viewport: desktop,
		level,
		edges: edgesAt(layout, [], level),
		palette,
		selectedFileId: "file_executor_test",
		hiddenFileIds: new Set(["file_executor_test"]),
	});
	const [dot, ...others] = pathsOf(calls, "fill", [palette.pointActive]);
	const owner = pointsAt(layout, level).find(({ id }) => id === "sub_execution");
	const place = projectionOf(layout, view, desktop).point(owner!.position);
	expect(others).toEqual([]);
	expect(apart(pointOf(dot![0]!), place)).toBeCloseTo(0, 6);
});

test("C15 a path alone says whether a file is a test", () => {
	const tests = [
		"foo.test.ts",
		"foo.spec.ts",
		"__tests__/foo.ts",
		"tests/a.go",
		"test_api.py",
		"http_test.go",
		"server/UserTests.java",
	];
	const others = [
		"app/contest.ts",
		"server/specification.ts",
		"src/latest.go",
		"testimonials.vue",
		"server/Latest.java",
	];
	expect([...tests, ...others].filter(isTestPath)).toEqual(tests);
});

test("C16 at every zoom an edge keeps its two ends, and no file counts twice", async () => {
	const kept = {
		"app/web/tests/page.test.ts": 'import "../page";\n',
		"lib/core/data.ts": "export const data = 1;\n",
	};
	const { manifest } = await snapshotOf(
		{ ...kept, "app/web/page.ts": "export {};\n", "app/web/tests/page.test.ts": "export {};\n" },
		{
			...kept,
			"app/web/page.ts": 'import "../../lib/core/data";\n',
			"app/api/route.ts": "export {};\n",
			"lib/core/data.ts": "export const data = 2;\n",
		},
	);
	const layout = layoutTerrain(manifest);
	const tests = testFiles(manifest);
	const everyFile = manifest.files.map(({ fileId }) => fileId).sort();
	const { shown } = edgesByShown(changedEdges(manifest), tests);
	const pair = {
		sourceFileId: idOf(manifest, "app/web/page.ts"),
		targetFileId: idOf(manifest, "lib/core/data.ts"),
	};
	const steps = Array.from(
		{ length: 61 },
		(_, step) => MIN_ZOOM * (MAX_ZOOM / MIN_ZOOM) ** (step / 60),
	);
	const seen = new Set<Level>();
	let level: Level | undefined;
	for (const zoom of [...steps, ...[...steps].reverse()]) {
		level = levelAt(layout, { ...initialView(layout), zoom }, desktop, level);
		seen.add(level);
		const holding = edgesAt(layout, shown, level).edges.filter(({ pairs }) =>
			pairs.some((it) => it.targetFileId === pair.targetFileId),
		);
		expect(holding).toHaveLength(1);
		expect(holding[0]?.pairs).toMatchObject([pair]);
		const points = pointsAt(layout, level, undefined, tests);
		const counted = points.flatMap((it) => [...it.fileIds, ...it.hiddenFileIds]);
		expect(new Set(counted).size).toBe(counted.length);
		// A test on its own has no point, and every other changed file has one.
		expect(everyFile.filter((id) => !counted.includes(id) && !tests.has(id))).toEqual([]);
	}
	expect([...seen].sort()).toEqual([...levels].sort());

	const countIn = (at: Level, areaId: string) =>
		pointsAt(layout, at).find(({ id }) => id === areaId)?.fileIds.length ?? 0;
	for (const system of manifest.systems) {
		const parts = manifest.subsystems.filter(({ systemId }) => systemId === system.id);
		const sum = parts.reduce((total, { id }) => total + countIn("subsystem", id), 0);
		expect(countIn("system", system.id), system.name).toBe(sum);
	}
	const total = manifest.systems.reduce((sum, { id }) => sum + countIn("system", id), 0);
	expect(total).toBe(everyFile.length);
});

test("C17 the change, each root and each file say how much of them was analyzed", async () => {
	const before = {
		"one/package.json": '{ "name": "one" }',
		"one/tsconfig.json": "{}",
		"one/a.ts": "export {};\n",
		"two/package.json": '{ "name": "two" }',
		"two/tsconfig.json": "{}",
		"two/cut.ts": "export {};\n",
		"two/data.json": "{}\n",
	};
	const { manifest } = await snapshotOf(before, {
		...before,
		"one/a.ts": 'import "./gone";\nimport "./also";\n',
		"two/cut.ts": "function (((\n",
		"two/data.json": '{ "a": 1 }\n',
	});
	expect(coverageLine(manifest)).toBe(
		"3 changed files · 1 parsed · 1 partly parsed · 1 file-only · 2 unresolved references",
	);
	const roots = rootCoverages(manifest);
	expect(roots.map(({ name, line }) => [name, line])).toEqual([
		["one", "1 changed file · 1 parsed · 2 unresolved references"],
		["two", "2 changed files · 1 partly parsed · 1 file-only"],
	]);
	expect(roots.map(({ reason }) => reason)).toEqual([
		"Partly analyzed. Head: 2 unresolved references.",
		expect.stringMatching(/^Partly analyzed\. /),
	]);
	const saysOf = (path: string) => fileCoverage(manifest, idOf(manifest, path));
	expect(saysOf("one/a.ts")).toBe("Parsed · 2 unresolved references");
	expect(saysOf("two/cut.ts")).toBe("Partly parsed");
	expect(saysOf("two/data.json")).toBe("File-only");
	// A recorded review has one record, for the repository, and every file takes it.
	expect(coverageLine(await recorded("pr-482"))).toBe("18 changed files · 18 parsed");
});

test("C18 a place that was partly analyzed isn't said to have been left alone", async () => {
	const before = { "a.ts": "export {};\n", "b.ts": "export {};\n", "data.json": "{}\n" };
	const { manifest } = await snapshotOf(before, {
		"a.ts": "function (((\n",
		"b.ts": "export const b = 1;\n",
		"data.json": '{ "a": 1 }\n',
	});
	const noteOn = (...paths: Array<string>) =>
		dependenciesNote(manifest, new Set(paths.map((path) => idOf(manifest, path))), 0);
	const partly = "Only part of this was analyzed, so there may be dependencies that aren't listed.";
	expect(noteOn("a.ts")).toBe(partly);
	expect(noteOn("b.ts", "data.json")).toBe(partly);
	expect(noteOn("data.json")).toBe("Dependencies weren't analyzed.");
	expect(undrawnNote(manifest, 0)).toBe(
		"Some files weren't analyzed, so there may be more connections.",
	);
});

test("C19 no sentence calls a list whole that isn't, with the tests hidden and shown", async () => {
	const manifest = await oneApi();
	const layout = layoutTerrain(manifest);
	const whole = "Every connection this change touches is on the map.";
	const noteAt = (level: Level, hidden: ReadonlySet<string>, given = manifest) => {
		const { shown, hidden: left } = edgesByShown(changedEdges(given), hidden);
		const undrawn = undrawnConnections(edgesAt(layout, shown, level), fileNames(given), left);
		return undrawnNote(given, undrawn.flatMap(({ connections }) => connections).length);
	};
	const tests = testFiles(manifest);
	// `src/use.ts` is in the same place as `src/api.ts` at each level, so its import is undrawn.
	const drawn = {
		...manifest,
		edges: manifest.edges.filter(
			({ sourceFileId }) => sourceFileId === idOf(manifest, "tests/api.test.ts"),
		),
	};
	for (const level of levels) {
		expect(noteAt(level, tests, drawn), level).toBeUndefined();
		expect(noteAt(level, new Set(), drawn), level).toBe(whole);
	}

	const use = idOf(manifest, "src/use.ts");
	const [given] = manifest.edges;
	const links = (count: number) => ({
		...drawn,
		edges: [
			...drawn.edges,
			...Array.from({ length: count }, (_, index): DependencyEdge => ({
				...given!,
				id: `link_${index}`,
				sourceFileId: use,
				target: { kind: "file", fileId: idOf(manifest, "tests/api.test.ts") },
			})),
		],
	});
	const full = links(UNCHANGED_LIMIT);
	const some =
		"This review may hold only some of the links between unchanged files, so there may be more connections.";
	for (const level of levels) {
		expect(noteAt(level, tests, full), level).toBe(some);
		expect(noteAt(level, new Set(), full), level).toBe(some);
		expect(noteAt(level, new Set(), links(UNCHANGED_LIMIT - 1)), level).toBe(whole);
	}

	const none = "No dependencies that this change touches";
	const atLimit =
		"No dependencies were found, but this review may hold only some of the links between unchanged files.";
	const api = new Set([idOf(manifest, "src/api.ts")]);
	expect(dependenciesNote(full, new Set([use]), 0)).toBe(atLimit);
	expect(dependenciesNote(full, new Set([...api, use]), 0)).toBe(atLimit);
	expect(dependenciesNote(full, new Set(), 0)).toBe(atLimit);
	// The change touches this file, and every link of one is in the review.
	expect(dependenciesNote(full, api, 0)).toBe(none);
	expect(dependenciesNote(manifest, new Set([use]), 0)).toBe(none);
	expect(dependenciesNote(manifest, new Set([use]), 1)).toBe(
		"Only the dependencies this change touches are listed.",
	);
});
