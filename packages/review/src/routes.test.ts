import { validate } from "@mergemap/contracts";
import type { Anchor, CheckRun, Coverage, DependencyEdge, Evidence } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { routesOf } from "./routes";
import type { RouteEdge, RouteGap, Routes, RoutesInput } from "./routes";
import { comparison, digestOf, edge, fileChange, objectId } from "./test-support";
import { verbs } from "./trace";

// A test's number is the criterion's in the plan.

type UnchangedFile = RoutesInput["manifest"]["unchangedFiles"][number];

/** A link between two files, one the change kept unless a field says otherwise. */
const link = (source: string, target: string, fields: Partial<RouteEdge> = {}): RouteEdge => ({
	...edge(source, target),
	change: "kept",
	...fields,
});

const gone = { change: "removed" } as const;
const unknown = { status: "unresolved", oldStatus: "resolved", change: "head-unknown" } as const;

const unchanged = (name: string): UnchangedFile => ({
	fileId: `file_${name}`,
	path: `src/${name}.ts`,
	blob: objectId("4"),
	ownerIds: [],
});

const removed = (name: string) =>
	fileChange(name, { status: "removed", newPath: null, newBlob: null, newMode: null });

const available = { status: "available" } as const;
const coverageOf = (
	name: string,
	semantics: Coverage["capabilities"]["semantics"] = {
		status: "partial",
		reason: "It can't be parsed.",
	},
): Coverage => ({
	scope: { kind: "file", fileId: `file_${name}` },
	capabilities: {
		repository: available,
		syntax: available,
		semantics,
		framework: available,
		verification: available,
	},
});

const finding = (name: string, state: Anchor["state"] = "current"): Evidence => ({
	id: `ev_${name}`,
	kind: "check",
	revision: comparison.head,
	source: "independent-check",
	recordedAt: "2026-12-01T10:00:00Z",
	summary: "It fails.",
	anchors: [
		{
			comparisonId: comparison.id,
			fileId: `file_${name}`,
			blob: objectId("2"),
			state,
			target: { kind: "file" },
		},
	],
});

const check = (name: string, evidenceIds: Array<string>): CheckRun => ({
	id: `check_${name}`,
	name,
	result: "failed",
	revision: comparison.head,
	output: "",
	completedAt: null,
	evidenceIds,
});

interface Made extends Partial<Omit<RoutesInput, "manifest">> {
	/** A changed file by its name, or whole. */
	changed: Array<string | RoutesInput["manifest"]["files"][number]>;
	unchangedNames?: Array<string>;
	coverage?: Array<Coverage>;
}

const made = ({ changed, unchangedNames = [], coverage = [], ...rest }: Made): RoutesInput => ({
	manifest: {
		comparison,
		files: changed.map((file) => (typeof file === "string" ? fileChange(file) : file)),
		unchangedFiles: unchangedNames.map(unchanged),
		coverage,
	},
	edges: [],
	isAtLimit: false,
	evidence: [],
	checks: [],
	...rest,
});

type MadeRoute = Routes["routes"][number];

const stopsOf = ({ path }: MadeRoute): Array<string> =>
	path.stops.map(({ fileId }) => fileId.replace("file_", ""));
const reasonsOf = ({ path }: MadeRoute): Array<string> => path.stops.map(({ reason }) => reason);
const gapsOf = ({ gaps }: MadeRoute, kind: RouteGap["kind"]): Array<RouteGap> =>
	gaps.filter((gap) => gap.kind === kind);

/** The stops of each route of a made review, by the file it starts at. */
const allStops = ({ routes }: Routes): Record<string, Array<string>> =>
	Object.fromEntries(
		routes.map((route) => {
			const [first = "", ...rest] = stopsOf(route);
			return [first, [first, ...rest]];
		}),
	);

/** The only route of a made review. */
function onlyRoute(input: RoutesInput): MadeRoute {
	const { routes } = routesOf(input);
	expect(routes).toHaveLength(1);
	return routes[0]!;
}

/** The route of a made review that starts at a file. */
function routeFrom(name: string, input: RoutesInput): MadeRoute {
	const route = routesOf(input).routes.find(({ path }) => path.id === `route_file_${name}`);
	if (route === undefined) {
		throw new Error(`No route starts at ${name}.`);
	}
	return route;
}

const firstReason =
	"The change touches this file. Tests aside, the analysis found no other changed file that leads to it.";

test("C2 every route starts at a changed entry point and asks a question no other route asks", () => {
	// The renamed file is now where the removed one was.
	const renamed = fileChange("moved", {
		status: "renamed",
		oldPath: "src/before.ts",
		newPath: "src/old.ts",
	});
	const nameless = fileChange("nameless", { oldPath: null, newPath: null });
	const { routes } = routesOf(
		made({
			changed: ["a", "b", "shared", removed("old"), renamed, nameless],
			edges: [
				link("a", "shared"),
				link("b", "shared"),
				link("old", "shared", gone),
				link("moved", "shared"),
				link("nameless", "shared"),
			],
		}),
	);

	expect(routes.map(({ path }) => [path.id, path.question])).toEqual([
		["route_file_nameless", "What does the change to file_nameless lead to?"],
		["route_file_a", "What does the change to src/a.ts lead to?"],
		["route_file_b", "What does the change to src/b.ts lead to?"],
		["route_file_moved", "What does the change to src/old.ts lead to?"],
		["route_file_old", "What did the removed src/old.ts lead to?"],
	]);
	for (const { path } of routes) {
		expect(path.origin).toBe("deterministic");
		expect(path.stops[0]).toMatchObject({
			fileId: path.id.replace("route_", ""),
			reason: firstReason,
		});
		expect(validate("review-path", path)).toEqual({ ok: true, value: path });
	}
});

test("C2 the routes with the most changed files come first, then by path", () => {
	const input = made({
		changed: ["a", "one", "b", "two", "three", "c", "four"],
		unchangedNames: ["one.test", "four.test"],
		edges: [
			link("a", "one"),
			link("one.test", "one"),
			link("b", "two"),
			link("b", "three"),
			link("c", "four"),
		],
	});
	// An unchanged test adds a stop to the route from a, and no changed file.
	expect(Object.keys(allStops(routesOf(input)))).toEqual(["b", "a", "c"]);
});

test.each(Object.entries(verbs))(
	"C3 a stop's reason names the link that led to it: %s",
	(kind, verb) => {
		const edges = [
			link("a", "b", { kind: kind as DependencyEdge["kind"] }),
			link("b.test", "b", { kind: kind as DependencyEdge["kind"] }),
			link("b", "c", { kind: kind as DependencyEdge["kind"] }),
		];
		const route = onlyRoute(made({ changed: ["a", "b", "b.test", "c"], edges }));

		expect(stopsOf(route)).toEqual(["a", "b", "b.test", "c"]);
		expect(reasonsOf(route)).toEqual([
			firstReason,
			`src/a.ts ${verb} this file.`,
			`This file ${verb} src/b.ts.`,
			`src/b.ts ${verb} this file.`,
		]);
		const { stops, edgeIds } = route.path;
		expect(edgeIds).toHaveLength(stops.length - 1);
		for (const [index, id] of edgeIds.entries()) {
			const followed = edges.find((it) => it.id === id)!;
			const ends = [followed.sourceFileId, (followed.target as { fileId: string }).fileId];
			expect(ends).toContain(stops[index + 1]!.fileId);
			expect(stops.slice(0, index + 1).some(({ fileId }) => ends.includes(fileId))).toBe(true);
		}
	},
);

test("C3 of two links between the same files, a route follows one the head has, then the first by ID", () => {
	const edges = [
		link("a", "b", { id: "edge_1", ...gone }),
		link("a", "b", { id: "edge_3", kind: "calls" }),
		link("a", "b", { id: "edge_2", kind: "reads" }),
	];
	const route = onlyRoute(made({ changed: ["a", "b"], edges }));

	expect(route.path.edgeIds).toEqual(["edge_2"]);
	expect(reasonsOf(route)[1]).toBe("src/a.ts reads this file.");
});

/** An anchor on one line of a side of a file. */
const lines = (name: string, side: "old" | "new", startLine: number): Anchor => ({
	comparisonId: comparison.id,
	fileId: `file_${name}`,
	blob: objectId(side === "old" ? "1" : "2"),
	state: "current",
	target: { kind: "lines", side, startLine, endLine: startLine, contextDigest: digestOf("5") },
});

test("a stop at the end of a link points at the line the link has there", () => {
	const call = lines("a", "new", 2);
	const route = lines("b", "new", 7);
	const between = lines("api", "new", 4);
	const input = made({
		changed: ["a", "b"],
		edges: [
			link("a", "b", { kind: "http", anchors: [call, between, lines("b", "old", 6), route] }),
		],
	});
	expect(onlyRoute(input).path.stops.map(({ anchor }) => anchor)).toEqual([whole("a", "2"), route]);
});

/** An anchor on a whole file. */
const whole = (name: string, blob: string) => ({
	comparisonId: comparison.id,
	fileId: `file_${name}`,
	blob: objectId(blob),
	state: "current",
	target: { kind: "file" },
});

test("C3 a stop points at its link only where the link is in the stop's own file", () => {
	const old = lines("a.test", "old", 1);
	const later = lines("a.test", "new", 9);
	const first = lines("a.test", "new", 3);
	const input = made({
		changed: ["a", "a.test", removed("b")],
		edges: [
			link("a", "b", { anchors: [lines("a", "new", 2)], ...gone }),
			link("a.test", "a", { anchors: [old, later, first] }),
		],
	});
	expect(onlyRoute(input).path.stops.map(({ anchor }) => anchor)).toEqual([
		whole("a", "2"),
		first,
		whole("b", "1"),
	]);
	const dropped = { ...input, edges: [link("a.test", "a", { anchors: [old], ...gone })] };
	expect(onlyRoute(dropped).path.stops[1]?.anchor).toEqual(old);
});

test.each(["unresolved", "candidate"] as const)(
	"C4 no route follows a link that is %s",
	(status) => {
		const input = made({
			changed: ["a", "b", "c", "c.test"],
			edges: [link("a", "b"), link("b", "c", { status }), link("c.test", "b", { status })],
		});
		const { routes, uncovered } = routesOf(input);

		expect(routes.map(stopsOf)).toEqual([["a", "b"]]);
		expect(routes[0]?.path.edgeIds).toEqual(["edge_a_b"]);
		expect(uncovered).toEqual(["file_c.test", "file_c"]);
	},
);

test.each<[RouteEdge["change"], string, string]>([
	["added", "src/a.ts now imports this file.", "This file now imports src/a.ts."],
	["removed", "src/a.ts no longer imports this file.", "This file no longer imports src/a.ts."],
	["kept", "src/a.ts imports this file.", "This file imports src/a.ts."],
	["unstated", "src/a.ts imports this file.", "This file imports src/a.ts."],
	["evidence-changed", "src/a.ts imports this file.", "This file imports src/a.ts."],
	["base-unknown", "src/a.ts imports this file.", "This file imports src/a.ts."],
])("C5 a link the change left %s is worded as that, in both directions", (change, from, to) => {
	const route = onlyRoute(
		made({
			changed: ["a", "b", "a.test"],
			edges: [link("a", "b", { change }), link("a.test", "a", { change })],
		}),
	);

	expect(stopsOf(route)).toEqual(["a", "a.test", "b"]);
	expect(reasonsOf(route).slice(1)).toEqual([to, from]);
});

/** The route of a file whose target has one more link, with some fields. */
const pastB = (fields: Partial<RouteEdge>) =>
	onlyRoute(made({ changed: ["a", "b", "c"], edges: [link("a", "b"), link("b", "c", fields)] }));

/** The one unknown link of that route. */
const gapAtB = (text: string) => [{ kind: "unknown-link", fileId: "file_b", text }];

test("C6 a link the analysis isn't sure of is a gap, and the file past it is no stop", () => {
	const lost = pastB(unknown);
	expect(stopsOf(lost)).toEqual(["a", "b"]);
	expect(gapsOf(lost, "unknown-link")).toEqual(
		gapAtB("The analysis couldn't tell whether src/b.ts still imports src/c.ts."),
	);
	const candidate = pastB({ status: "candidate" });
	expect(stopsOf(candidate)).toEqual(["a", "b"]);
	expect(gapsOf(candidate, "unknown-link")).toEqual(
		gapAtB("The analysis isn't sure that src/b.ts imports src/c.ts."),
	);
	// The head no longer has it, so there's nothing to be sure of.
	expect(gapsOf(pastB({ status: "candidate", ...gone }), "unknown-link")).toEqual([]);
});

test("C6 an unknown link the route wouldn't have followed is no gap", () => {
	const route = onlyRoute(
		made({
			changed: ["a", "b", "a.test"],
			unchangedNames: ["other.test", "helper"],
			edges: [
				link("a", "b"),
				link("a", "b", { id: "edge_maybe", status: "candidate" }),
				link("a.test", "a"),
				link("a.test", "b", unknown),
				link("other.test", "a", unknown),
				link("a", "helper", unknown),
			],
		}),
	);
	expect(gapsOf(route, "unknown-link")).toEqual([]);
});

test("C6 an unknown link to a test is a gap, once for the unchanged tests of a stop", () => {
	const route = onlyRoute(
		made({
			changed: ["a", "b", "a.test"],
			unchangedNames: ["y.test", "z.test"],
			edges: [
				link("a", "b"),
				link("a.test", "a", unknown),
				link("z.test", "b", { id: "edge_1", ...unknown }),
				link("y.test", "b", { id: "edge_2", ...unknown }),
			],
		}),
	);
	expect(stopsOf(route)).toEqual(["a", "b"]);
	expect(gapsOf(route, "unknown-link").map(({ text }) => text)).toEqual([
		"The analysis couldn't tell whether src/a.test.ts still imports src/a.ts.",
		"The analysis couldn't tell whether src/y.test.ts still imports src/b.ts.",
	]);
	expect(gapsOf(route, "no-check-found")).toHaveLength(1);
});

test("C6 an unknown link to a removed test is a gap", () => {
	// Its import is still there, and the head can't say where it leads.
	const input = made({
		changed: ["a", "b", removed("a.test")],
		edges: [link("a", "b"), link("a", "a.test", unknown)],
	});
	expect(gapsOf(onlyRoute(input), "unknown-link").map(({ text }) => text)).toEqual([
		"The analysis couldn't tell whether src/a.ts still imports src/a.test.ts.",
	]);
});

test("C6 a stop that wasn't analyzed whole is a gap with its reason, and a test isn't", () => {
	const route = onlyRoute(
		made({
			changed: ["a", "b", "a.test"],
			edges: [link("a", "b"), link("a.test", "a")],
			coverage: [coverageOf("a", available), coverageOf("b"), coverageOf("a.test")],
		}),
	);
	expect(gapsOf(route, "not-analyzed")).toEqual([
		{
			kind: "not-analyzed",
			fileId: "file_b",
			text: "src/b.ts wasn't analyzed whole, so links from it may be missing. It can't be parsed.",
		},
	]);
});

test("C6 a review at its limit of links says so, only where no test was found", () => {
	const input = made({ changed: ["a", "b"], edges: [link("a", "b")], isAtLimit: true });

	expect(onlyRoute(input).gaps.map(({ kind }) => kind)).toEqual(["no-check-found", "link-limit"]);
	expect(gapsOf(onlyRoute(input), "link-limit")).toEqual([
		{
			kind: "link-limit",
			text: "This review holds only some of the links between unchanged files, so a test that reaches this route through one may be missing.",
		},
	]);
	expect(onlyRoute({ ...input, isAtLimit: false }).gaps.map(({ kind }) => kind)).toEqual([
		"no-check-found",
	]);
	const tested = made({
		changed: ["a", "b", "b.test"],
		edges: [link("a", "b"), link("b.test", "b")],
		isAtLimit: true,
	});
	expect(onlyRoute(tested).gaps).toEqual([]);
});

test("C6 an unknown link into the first stop is a gap of both routes", () => {
	const input = made({
		changed: ["a", "b", "c"],
		edges: [link("a", "b", unknown), link("b", "c")],
	});
	const text = "The analysis couldn't tell whether src/a.ts still imports src/b.ts.";

	expect(allStops(routesOf(input))).toEqual({ a: ["a"], b: ["b", "c"] });
	expect(gapsOf(routeFrom("a", input), "unknown-link")).toEqual([
		{ kind: "unknown-link", fileId: "file_a", text },
	]);
	expect(gapsOf(routeFrom("b", input), "unknown-link")).toEqual([
		{ kind: "unknown-link", fileId: "file_b", text },
	]);
	expect(reasonsOf(routeFrom("b", input))[0]).toBe(firstReason);
});

test("C6 an unknown link into any file of the first circle is a gap, and one from a test isn't", () => {
	const input = made({
		changed: ["a", "b", "c", "x", "c.test"],
		edges: [
			link("a", "b"),
			link("b", "a"),
			link("b", "c"),
			link("x", "b", unknown),
			link("x", "b", { id: "edge_again", ...unknown }),
			link("x", "c", unknown),
			link("b", "a", { id: "edge_inside", kind: "calls", ...unknown }),
			link("c.test", "c"),
			link("c.test", "a", unknown),
		],
	});
	expect(gapsOf(routeFrom("a", input), "unknown-link")).toEqual([
		{
			kind: "unknown-link",
			fileId: "file_b",
			text: "The analysis couldn't tell whether src/x.ts still imports src/b.ts.",
		},
	]);
});

test("C6 a changed file off the route that wasn't analyzed whole is one gap of the route", () => {
	const input = made({
		changed: ["a", "a2", "b", "c", "d.test"],
		edges: [link("b", "c")],
		coverage: [coverageOf("a"), coverageOf("a2"), coverageOf("d.test")],
	});
	const text =
		"Some changed files that aren't on this route weren't analyzed whole, so one of them may lead to src/b.ts.";

	expect(gapsOf(onlyRoute(input), "not-analyzed")).toEqual([{ kind: "not-analyzed", text }]);
	expect(reasonsOf(onlyRoute(input))[0]).toBe(firstReason);
	const onlyTest = {
		...input,
		manifest: { ...input.manifest, coverage: [coverageOf("d.test"), coverageOf("a", available)] },
	};
	expect(gapsOf(onlyRoute(onlyTest), "not-analyzed")).toEqual([]);
});

const noCheckFound = (input: RoutesInput): number =>
	gapsOf(onlyRoute(input), "no-check-found").length;

test("C7 a route ends at a test, and never reaches what only the test leads to", () => {
	const input = made({
		changed: ["a", "a.test", "b"],
		edges: [link("a.test", "a"), link("a.test", "b")],
	});
	expect(stopsOf(routeFrom("a", input))).toEqual(["a", "a.test"]);
	expect(stopsOf(routeFrom("b", input))).toEqual(["b", "a.test"]);
	expect(routeFrom("a", input).gaps).toEqual([]);

	// The same with a file the test only leads to, and one that leads to the test.
	const through = made({
		changed: ["a", "tests/helper", "b"].map((name) =>
			fileChange(name, { oldPath: `${name}.ts`, newPath: `${name}.ts` }),
		),
		edges: [link("a", "tests/helper"), link("tests/helper", "b")],
	});
	expect(stopsOf(routeFrom("a", through))).toEqual(["a", "tests/helper"]);
	expect(reasonsOf(routeFrom("a", through))[1]).toBe("a.ts imports this file.");
});

test("C7 a check that reports a finding on a stop is in its reason, and adds no stop or link", () => {
	const input = made({
		changed: ["a", "b"],
		edges: [link("a", "b")],
		evidence: [finding("a")],
		checks: [check("Lint", ["ev_a", "ev_lost"]), check("Cancellation", ["ev_a"])],
	});
	const route = onlyRoute(input);

	expect(stopsOf(route)).toEqual(["a", "b"]);
	expect(route.path.edgeIds).toEqual(["edge_a_b"]);
	expect(reasonsOf(route)).toEqual([
		`${firstReason} The check “Cancellation” reports a finding here. The check “Lint” reports a finding here.`,
		"src/a.ts imports this file.",
	]);
	expect(route.gaps).toEqual([]);

	// A finding that no check supports, or that isn't on this revision, is no check on the route.
	expect(noCheckFound({ ...input, checks: [check("Lint", [])] })).toBe(1);
	expect(noCheckFound({ ...input, evidence: [finding("a", "outdated")] })).toBe(1);
});

test("C7 a route with neither a test nor a check says so, and not that none exists", () => {
	const input = made({ changed: ["a", "b"], edges: [link("a", "b")] });
	const textOf = (checks: RoutesInput["checks"]) =>
		gapsOf(onlyRoute({ ...input, checks }), "no-check-found").map(({ text }) => text);

	expect(textOf([])).toEqual([
		"No test or check was found on this route. There may be one that this review doesn't show.",
	]);
	expect(textOf(null)).toEqual([
		"No test was found on this route, and this review's checks couldn't be read.",
	]);
});

test("C7 a removed test never hides an unchanged one that still tests the stop", () => {
	const input = made({
		changed: ["a", removed("a.test")],
		unchangedNames: ["other.test"],
		edges: [link("a.test", "a", gone), link("other.test", "a")],
	});
	expect(stopsOf(onlyRoute(input))).toEqual(["a", "a.test", "other.test"]);
	expect(reasonsOf(onlyRoute(input)).slice(1)).toEqual([
		"This file no longer imports src/a.ts.",
		"This file imports src/a.ts. The change leaves this test alone.",
	]);
	expect(noCheckFound(input)).toBe(0);
});

test("C7 an unchanged test whose link is gone never stands in for one that has it", () => {
	const input = made({
		changed: ["a"],
		unchangedNames: ["one.test", "two.test"],
		edges: [link("one.test", "a", gone), link("two.test", "a")],
	});
	expect(stopsOf(onlyRoute(input))).toEqual(["a", "two.test"]);
	expect(noCheckFound(input)).toBe(0);
});

test("C7 a changed test comes after the first stop it still tests", () => {
	const input = made({
		changed: ["a", "b", "c", "x.test"],
		edges: [link("a", "b"), link("b", "c"), link("x.test", "a", gone), link("x.test", "b")],
	});
	expect(stopsOf(onlyRoute(input))).toEqual(["a", "b", "x.test", "c"]);
	expect(reasonsOf(onlyRoute(input))[2]).toBe("This file imports src/b.ts.");
	expect(noCheckFound(input)).toBe(0);
});

test.each([
	["a removed test", removed("a.test"), {}],
	["a removed link", "a.test", gone],
])("C7 %s alone is no test on the route", (_, file, fields) => {
	const input = made({ changed: ["a", file], edges: [link("a.test", "a", fields)] });

	expect(stopsOf(onlyRoute(input))).toEqual(["a", "a.test"]);
	expect(noCheckFound(input)).toBe(1);
});

/** Two links from a test to one file. */
const twice = (name: string) => [link(name, "a"), link(name, "a", { id: "edge_z", kind: "calls" })];

test("C7 a test with two links to a stop is one test", () => {
	const changed = made({ changed: ["a", "a.test"], edges: twice("a.test") });
	expect(stopsOf(onlyRoute(changed))).toEqual(["a", "a.test"]);

	const alone = made({ changed: ["a"], unchangedNames: ["x.test"], edges: twice("x.test") });
	expect(reasonsOf(onlyRoute(alone))[1]).toBe(
		"This file imports src/a.ts. The change leaves this test alone.",
	);
});

test("C7 a stop takes one unchanged test, only where nothing on the route tests it", () => {
	const unchangedNames = ["x.test", "y.test", "z.test"];
	const edges = [
		link("a", "b"),
		link("x.test", "a"),
		link("y.test", "a"),
		link("z.test", "a"),
		link("x.test", "b"),
		link("y.test", "b"),
	];
	const route = onlyRoute(made({ changed: ["a", "b"], unchangedNames, edges }));
	expect(stopsOf(route)).toEqual(["a", "x.test", "b"]);
	expect(reasonsOf(route)[1]).toBe(
		"This file imports src/a.ts. The change leaves this test alone. 2 more unchanged tests link to src/a.ts.",
	);

	const changedToo = made({
		changed: ["a", "b", "b.test"],
		unchangedNames,
		edges: [...edges.filter(({ id }) => id !== "edge_z.test_a"), link("b.test", "b")],
	});
	expect(stopsOf(onlyRoute(changedToo))).toEqual(["a", "x.test", "b", "b.test"]);
	expect(reasonsOf(onlyRoute(changedToo))[1]).toMatch(
		/1 more unchanged test links to src\/a\.ts\.$/,
	);
});

test("C9 every changed file is on a route or uncovered, whatever its sides", () => {
	const input = made({
		changed: [
			"a",
			removed("gone"),
			fileChange("moved", { status: "renamed", oldPath: "src/was.ts" }),
			fileChange("blobless", { oldBlob: null, newBlob: null }),
			"alone",
			removed("alone.test"),
			"only",
		],
		unchangedNames: ["left.test"],
		edges: [
			link("a", "gone", gone),
			link("a", "moved"),
			link("a", "blobless"),
			link("blobless", "alone"),
			link("left.test", "only", gone),
			link("a", "nowhere"),
			link("a", "a"),
			link("a", "alone", { target: { kind: "unresolved", reference: "./alone" } }),
		],
	});
	const { routes, uncovered } = routesOf(input);

	expect(routes.map(stopsOf)).toEqual([["a", "gone", "moved"]]);
	// A file whose one link is a test's that dropped it starts no route.
	expect(uncovered).toEqual(["file_alone.test", "file_alone", "file_blobless", "file_only"]);
	const held = [
		...routes.flatMap(({ path }) => path.stops.map(({ fileId }) => fileId)),
		...uncovered,
	];
	expect(held.sort()).toEqual(input.manifest.files.map(({ fileId }) => fileId).sort());
});

test("C10 uncovered files are apart from the routes", () => {
	const none = made({
		changed: ["a.test", "b.test", "readme", "notes"],
		edges: [link("a.test", "b.test")],
	});
	expect(routesOf(none)).toEqual({
		routes: [],
		uncovered: ["file_a.test", "file_b.test", "file_notes", "file_readme"],
	});

	const one = made({ changed: ["a", "b", "notes"], edges: [link("a", "b")] });
	expect(allStops(routesOf(one))).toEqual({ a: ["a", "b"] });
	expect(routesOf(one).uncovered).toEqual(["file_notes"]);
	expect(routesOf(made({ changed: [] }))).toEqual({ routes: [], uncovered: [] });
});

/** A list in another order. */
const rotated = <T>([first, ...rest]: Array<T>): Array<T> =>
	first === undefined ? [] : [...rest, first];
const reversed = <T>(list: Array<T>): Array<T> => [...list].reverse();

test("C11 the same review gives the same routes in whatever order its records come", () => {
	const input = made({
		changed: ["a", "b", "c", "d", "e", "x", "a.test", "c.test", removed("old")],
		unchangedNames: ["m.test", "n.test", "o.test"],
		edges: [
			link("a", "b"),
			link("b", "c"),
			link("c", "b"),
			link("a", "c", { id: "edge_twice" }),
			link("a", "c", { kind: "calls" }),
			link("d", "e"),
			link("e", "d"),
			link("x", "d", unknown),
			link("x", "e", { status: "candidate" }),
			link("old", "b", gone),
			link("a.test", "b"),
			link("c.test", "c"),
			link("m.test", "e"),
			link("n.test", "e"),
			link("o.test", "a", unknown),
		],
		coverage: [coverageOf("b"), coverageOf("e"), coverageOf("x")],
		evidence: [finding("a"), finding("c")],
		checks: [check("Two", ["ev_a", "ev_c"]), check("One", ["ev_c"])],
		isAtLimit: true,
	});
	const expected = JSON.stringify(routesOf(input));
	for (const reorder of [rotated, reversed]) {
		const { manifest, edges, evidence, checks } = input;
		const other = {
			...input,
			manifest: {
				...manifest,
				files: reorder(manifest.files),
				unchangedFiles: reorder(manifest.unchangedFiles),
				coverage: reorder(manifest.coverage),
			},
			edges: reorder(edges),
			evidence: reorder(evidence),
			checks: reorder(checks ?? []),
		};
		expect(JSON.stringify(routesOf(other))).toBe(expected);
	}
});

test("C12 a circle is one route, and each of its files is one stop", () => {
	const circle = [link("b", "c"), link("c", "d"), link("d", "b")];
	const reason =
		"This file and others in the change lead to each other in a circle. Tests aside, the analysis found no other changed file that leads to them.";

	const alone = onlyRoute(made({ changed: ["d", "c", "b"], edges: circle }));
	expect(stopsOf(alone)).toEqual(["b", "c", "d"]);
	expect(reasonsOf(alone)[0]).toBe(reason);

	// The file whose path sorts first is past the circle, so it starts nothing.
	const input = made({ changed: ["a", "b", "c", "d"], edges: [...circle, link("c", "a")] });
	expect(stopsOf(onlyRoute(input))).toEqual(["b", "c", "a", "d"]);

	// A file with a link to itself is no circle.
	const self = made({ changed: ["a", "b"], edges: [link("a", "a"), link("a", "b")] });
	expect(stopsOf(onlyRoute(self))).toEqual(["a", "b"]);
	expect(reasonsOf(onlyRoute(self))[0]).toBe(firstReason);

	// A file that leads into the circle starts the route instead.
	const into = made({ changed: ["b", "c", "d", "z"], edges: [...circle, link("z", "d")] });
	expect(stopsOf(onlyRoute(into))).toEqual(["z", "d", "b", "c"]);
	expect(reasonsOf(onlyRoute(into))[0]).toBe(firstReason);
});

/** What this test needs of Node, whose types this package leaves out. */
declare const process: {
	threadCpuUsage(since?: CpuUsage): CpuUsage;
};
/** Microseconds of processor time. */
interface CpuUsage {
	user: number;
	system: number;
}

const LIMIT_MS = 100;
const FILES = 340;
const LINKS = 2000;
const numbered = (index: number): string => `f${String(index).padStart(3, "0")}`;
/** The upper half leads to the lower half, which is dense and has no circle. */
const manyStarts = Array.from({ length: LINKS }, (_, index) => {
	const half = FILES / 2;
	const source = index % FILES;
	const step = 1 + Math.floor(index / FILES);
	return source < half
		? link(numbered(source), numbered(half + ((source * 7 + step) % half)), { id: `edge_${index}` })
		: link(numbered(source), numbered(Math.min(source + step, FILES - 1)), { id: `edge_${index}` });
});
const oneCircle = Array.from({ length: LINKS }, (_, index) => {
	const source = index % FILES;
	const step = 1 + Math.floor(index / FILES) * 11;
	return link(numbered(source), numbered((source + step) % FILES), { id: `edge_${index}` });
});

test.each([
	["170 entry points", manyStarts, 170],
	["one circle", oneCircle, 1],
])("C14 routes over 340 files and 2,000 links take under 100 ms: %s", (_, edges, count) => {
	const input = made({ changed: Array.from({ length: FILES }, (__, i) => numbered(i)), edges });
	const times = Array.from({ length: 5 }, () => {
		// The work is all on this thread, so its processor time is what it takes on a free processor.
		// The clock would count the waiting too, while the gate runs other packages' tests beside it.
		const start = process.threadCpuUsage();
		expect(routesOf(input).routes).toHaveLength(count);
		const { user, system } = process.threadCpuUsage(start);
		return (user + system) / 1000;
	}).sort((a, b) => a - b);

	expect(times[2]).toBeLessThan(LIMIT_MS);
});
