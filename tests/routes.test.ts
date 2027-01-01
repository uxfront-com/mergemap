import { beforeEach, expect, test, vi } from "vitest";

import { unanalyzed } from "../apps/web/app/review/coverage";
import type { CheckRun, Evidence, SnapshotManifest } from "../packages/contracts/src/index";
import { useHome } from "../packages/git/src/test-support";
import { changedEdges, isAtUnchangedLimit } from "../packages/graph/src/index";
import { fixtureNames, openFixture } from "../packages/replay/src/index";
import { isTestPath, routesOf } from "../packages/review/src/index";
import type { Routes } from "../packages/review/src/index";
import { buildTime, snapshotOf } from "./engine";

// The routes of reviews that the real engine read, and of the recorded ones. A test's number is the
// criterion's in the plan.

beforeEach(() => void useHome());
vi.setConfig({ testTimeout: buildTime });

const routesIn = (
	manifest: SnapshotManifest,
	{ evidence = [], checks = [] }: { evidence?: Array<Evidence>; checks?: Array<CheckRun> } = {},
): Routes =>
	routesOf({
		manifest,
		edges: changedEdges(manifest),
		isAtLimit: isAtUnchangedLimit(manifest),
		evidence,
		checks,
	});

/** Each file's path, by its ID. */
const pathsOf = ({ files, unchangedFiles }: SnapshotManifest): Map<string, string> =>
	new Map([
		...files.map(({ fileId, oldPath, newPath }) => [fileId, newPath ?? oldPath ?? ""] as const),
		...unchangedFiles.map(({ fileId, path }) => [fileId, path] as const),
	]);

/** The path of each stop, by route. */
function stopPaths(manifest: SnapshotManifest): Array<Array<string | undefined>> {
	const paths = pathsOf(manifest);
	return routesIn(manifest).routes.map(({ path }) =>
		path.stops.map(({ fileId }) => paths.get(fileId)),
	);
}

test("C1 a live review's own data gives a route from its entry point to a test", async () => {
	const { manifest } = await snapshotOf(
		{
			"src/server.ts": 'import { greet } from "./greet";\ngreet();\n',
			"src/greet.ts": "export const greet = () => 1;\n",
			"src/greet.test.ts": 'import { greet } from "./greet";\ngreet();\n',
		},
		{
			"src/server.ts": 'import { greet } from "./greet";\ngreet("you");\n',
			"src/greet.ts": "export const greet = (name = 1) => name;\n",
			"src/greet.test.ts": 'import { greet } from "./greet";\ngreet("me");\n',
		},
	);
	expect(stopPaths(manifest)).toEqual([["src/server.ts", "src/greet.ts", "src/greet.test.ts"]]);

	const { routes, uncovered } = routesIn(manifest);
	expect(uncovered).toEqual([]);
	expect(routes[0]?.gaps).toEqual([]);
	expect(routes[0]?.path.stops.map(({ reason }) => reason).slice(1)).toEqual([
		"src/server.ts imports this file.",
		"This file imports src/greet.ts.",
	]);
	// The test's own import, which is its first line on the head.
	expect(routes[0]?.path.stops[2]?.anchor).toMatchObject({
		fileId: manifest.files.find(({ newPath }) => newPath === "src/greet.test.ts")?.fileId,
		target: { kind: "lines", side: "new", startLine: 1 },
	});
});

test("C6 the stops with a gap for their analysis are the ones the app says weren't analyzed", async () => {
	const broken = "function (((\n";
	const { manifest } = await snapshotOf(
		{
			"src/start.ts": 'import "./whole";\nimport "./broken";\n',
			"src/whole.ts": "export const whole = 1;\n",
			"src/broken.ts": "export const broken = 1;\n",
			"src/whole.test.ts": 'import "./whole";\n',
		},
		{
			"src/start.ts": 'import "./whole";\nimport "./broken";\nexport {};\n',
			"src/whole.ts": "export const whole = 2;\n",
			"src/broken.ts": `export const broken = 2;\n${broken}`,
			"src/whole.test.ts": `import "./whole";\n${broken}`,
		},
	);
	const paths = pathsOf(manifest);
	const said = unanalyzed(manifest);
	const { routes } = routesIn(manifest);
	expect(routes).toHaveLength(1);
	for (const { path, gaps } of routes) {
		const stops = path.stops.map(({ fileId }) => fileId);
		const expected = stops.filter(
			(fileId) => said.has(fileId) && !isTestPath(paths.get(fileId) ?? ""),
		);
		expect(expected.map((fileId) => paths.get(fileId))).toEqual(["src/broken.ts"]);
		expect(gaps.flatMap(({ kind, fileId }) => (kind === "not-analyzed" ? [fileId] : []))).toEqual(
			expected,
		);
		// The test wasn't analyzed whole either, and no gap says so.
		expect(stops.filter((fileId) => said.has(fileId))).toHaveLength(2);
	}
});

test("C8 a route of #482 goes from Execution to Storage, and its step reads the same both ways", async () => {
	const { manifest, evidence, checks } = (await openFixture("pr-482")).review;
	const { routes } = routesIn(manifest, { evidence, checks });
	const { path } = routes.find(({ path: { id } }) => id === "route_file_notify")!;
	const ids = path.stops.map(({ fileId }) => fileId);
	const to = ids.indexOf("file_database");

	// Forward, the step into a stop is the link before it. Back, it's that same link.
	const edgeId = path.edgeIds[to - 1];
	expect(edgeId).toBe("edge_scheduler_database");
	const edge = manifest.edges.find(({ id }) => id === edgeId)!;
	expect(edge.sourceFileId).toBe("file_scheduler");
	expect(edge.target).toEqual({ kind: "file", fileId: "file_database" });
	expect(ids.indexOf("file_scheduler")).toBeGreaterThanOrEqual(0);
	expect(ids.indexOf("file_scheduler")).toBeLessThan(to);
	expect(path.stops[to]?.reason).toBe("src/execution/scheduler.ts imports this file.");

	const ownersOf = (fileId: string) =>
		manifest.files.find((file) => file.fileId === fileId)?.ownerIds;
	expect(ownersOf("file_scheduler")).toEqual(["sub_execution"]);
	expect(ownersOf("file_database")).toEqual(["sub_storage"]);

	// A check's finding on the way doesn't end the route.
	expect(path.stops[ids.indexOf("file_executor")]?.reason).toMatch(
		/The check “Cancellation” reports a finding here\.$/,
	);
});

test.each([
	["pr-482", 4, 0],
	["scale/anchors", 2, 9],
	["scale/patterns", 0, 340],
] as const)("C9 every changed file of %s is on a route or uncovered", async (name, count, left) => {
	const { manifest, evidence, checks } = (await openFixture(name)).review;
	const { routes, uncovered } = routesIn(manifest, { evidence, checks });
	expect(fixtureNames).toContain(name);
	expect(routes).toHaveLength(count);
	expect(uncovered).toHaveLength(left);

	const changed = manifest.files.map(({ fileId }) => fileId);
	const stops = routes.flatMap(({ path }) => path.stops.map(({ fileId }) => fileId));
	const held = new Set([...stops.filter((fileId) => changed.includes(fileId)), ...uncovered]);
	expect([...held].sort()).toEqual([...changed].sort());
	expect(stops.filter((fileId) => uncovered.includes(fileId))).toEqual([]);
});

test("C13 a made repository that shares no name with the fixtures gives its routes", async () => {
	const names = {
		"kitchen/oven.ts": 'import "./tray";\nimport "./timer";\n',
		"kitchen/tray.ts": 'import "../pantry/flour";\n',
		"kitchen/timer.ts": "export const minutes = 1;\n",
		"kitchen/bell.ts": 'import "./timer";\n',
		"pantry/flour.ts": "export const grams = 1;\n",
		"pantry/flour.spec.ts": 'import "./flour";\n',
		"recipe.md": "Bake.\n",
	};
	const after = Object.fromEntries(
		Object.entries(names)
			.filter(([path]) => path !== "pantry/flour.spec.ts")
			.map(([path, text]) => [
				path,
				path.endsWith(".ts") ? `${text}export {};\n` : `${text}Eat.\n`,
			]),
	);
	const { manifest } = await snapshotOf(names, { ...names, ...after });
	const recorded = await Promise.all(
		fixtureNames.map(async (name) => (await openFixture(name)).review.manifest),
	);
	const known = new Set(recorded.flatMap((it) => [...pathsOf(it).values()]));
	expect(Object.keys(names).filter((path) => known.has(path))).toEqual([]);

	expect(stopPaths(manifest)).toEqual([
		[
			"kitchen/oven.ts",
			"kitchen/timer.ts",
			"kitchen/tray.ts",
			"pantry/flour.ts",
			"pantry/flour.spec.ts",
		],
		["kitchen/bell.ts", "kitchen/timer.ts"],
	]);
	const paths = pathsOf(manifest);
	expect(routesIn(manifest).uncovered.map((fileId) => paths.get(fileId))).toEqual(["recipe.md"]);
});
