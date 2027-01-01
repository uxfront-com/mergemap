import "fake-indexeddb/auto";
import { files, madeUpReview as madeUpAnswer } from "@mergemap/api/made-up-review";
import type { MadeUpReview } from "@mergemap/api/made-up-review";
import type { ReviewPath, SnapshotManifest } from "@mergemap/contracts";
import { UNCHANGED_LIMIT } from "@mergemap/graph";
import { expect, test } from "vitest";

import { fileIdsOf, projectSnapshot } from "../../../../packages/sync/src/project";
import { browserLock } from "./browser-store";
import { hostedReviews } from "./hosted-provider";
import { madeUpService } from "./hosted-support";
import { liveReviews } from "./live-provider";
import { madeUpCommand } from "./live-support";
import { reviewNames } from "./map-text";
import { orderOf } from "./navigator";
import type { Review } from "./provider";
import { importOf, linked, linkedReview } from "./route-test-support";
import {
	gapsAt,
	gapsOfRoute,
	hasUnanalyzed,
	isFinished,
	linksOf,
	openingOf,
	placeOf,
	progressOf,
	stepAt,
	withRoutes,
} from "./routes";
import { anchorAt, madeUpReview } from "./test-support";
import { finishedText, routeLabel } from "./words";

// A test's number is the criterion's in the plan.

const locally = async (made: MadeUpReview): Promise<Review> =>
	liveReviews((await madeUpCommand(made)).fetchAs("user_1")).open("rev_1");
const hosted = async (made: MadeUpReview): Promise<Review> =>
	hostedReviews({
		fetch: (await madeUpService(made)).fetch,
		database: () => indexedDB,
		lock: browserLock(undefined),
		signIn: { remember: () => {}, start: async () => {}, arrive: () => undefined },
		channel: { post: () => {}, listen: () => {} },
		onWake: () => {},
	}).open("rev_1");
/** The linked review with other records in its manifest. */
async function linkedWith(
	change: (manifest: SnapshotManifest) => Partial<SnapshotManifest>,
): Promise<Review> {
	const made = await linkedReview();
	return locally({ ...made, manifest: { ...made.manifest, ...change(made.manifest) } });
}
function routeIn(review: Review, fileId: string): ReviewPath {
	const route = review.paths.find(({ id }) => id === `route_${fileId}`);
	if (route === undefined) {
		throw new Error(`No route starts at ${fileId}.`);
	}
	return route;
}

/** A made-up anchor on line 1 of a side. */
const onLine = (side: "old" | "new") => ({
	...anchorAt("file_a", 1),
	target: {
		kind: "lines" as const,
		side,
		startLine: 1,
		endLine: 1,
		contextDigest: `sha256:${"0".repeat(64)}`,
	},
});
const stopAt = (line: number) => ({
	fileId: "file_a",
	anchor: anchorAt("file_a", line),
	reason: "",
});
/** Every gap the page shows somewhere under a route or at a stop. */
const shown = ({ paths }: Review, from: Review) =>
	paths.flatMap((path) => [
		...gapsOfRoute(from, path.id),
		...path.stops.flatMap(({ fileId }) => gapsAt(from, path.id, fileId)),
	]);
const all = (from: Review) => [...(from.gaps?.values() ?? [])].flat();
/** Whether a gap is the one that's said once for the review. */
const isOnce = ({ kind, fileId }: { kind: string; fileId?: string }) =>
	kind === "not-analyzed" && fileId === undefined;

test.each([
	["local", locally],
	["hosted", hosted],
])("C1 a %s review lists a route for each entry, with a reason at every stop", async (_, open) => {
	const review = await open(await linkedReview());
	expect(
		review.paths.map(({ question, stops }) => [
			question,
			stops.map(({ fileId, reason }) => [fileId, reason]),
		]),
	).toEqual(
		["first", "second", "third"].map((name) => [
			`What does the change to src/${name}.ts lead to?`,
			[
				[
					`file_${name}`,
					"The change touches this file. Tests aside, the analysis found no other changed file that leads to it.",
				],
				[
					files.changed,
					`src/${name}.ts ${name === "third" ? "imports" : "now imports"} this file.`,
				],
				[linked.test, "This file imports src/changed.ts. The change leaves this test alone."],
			],
		]),
	);
	expect(await open(await madeUpAnswer())).toMatchObject({ paths: [] });
});

test("C1 the routes come after the ones a review came with", () => {
	const review = madeUpReview();
	expect(withRoutes(review).paths).toEqual(review.paths);
});

test("C2 a question, a reason and a gap name a withheld file as Tree does", async () => {
	const made = await linkedReview();
	const { manifest: local } = made;
	const projected = await projectSnapshot(
		{ manifest: local, behaviorChanges: [], evidence: made.evidence, patterns: [] },
		local.comparison,
		"metadata-only",
		fileIdsOf(local, local.comparison),
	);
	if ("failed" in projected) {
		throw new Error(projected.failed);
	}
	const { manifest, evidence } = projected;
	const review = await hosted({ ...made, manifest, evidence });
	const names = reviewNames(review);
	expect(review.paths.length).toBeGreaterThan(0);

	const gaps = [...(review.gaps?.values() ?? [])].flat().map(({ text }) => text);
	expect(gaps.length).toBeGreaterThan(0);
	const reasons = review.paths.flatMap(({ stops }) => stops.map(({ reason }) => reason));
	const texts = [...review.paths.map(({ question }) => question), ...reasons, ...gaps];
	expect(texts.join("\n")).not.toMatch(/withheld/i);
	for (const { oldPath, newPath } of local.files) {
		expect(texts.join("\n")).not.toContain(newPath ?? oldPath);
	}
	for (const { question, stops } of review.paths) {
		const name = names.get(stops[0]?.fileId ?? "");
		expect(name).toMatch(/^Restricted file \d+$/);
		expect(question).toBe(`What does the change to ${name} lead to?`);
	}
});

test("C3 each origin has its own label, and a teaching route has one whatever its origin", () => {
	const labels = (["authored", "deterministic", "model"] as const).map((origin) =>
		routeLabel({ id: "path_1", origin }, undefined),
	);
	const teaching = routeLabel({ id: "path_1", origin: "deterministic" }, new Set(["path_1"]));
	expect([...labels, teaching]).toEqual([
		"Authored",
		"Automatic",
		"Suggested by a model",
		"Teaching route",
	]);
});

test("C6 the link that led to a stop comes first, and a step back never turns it around", async () => {
	const review = await locally(await linkedReview());
	const linksAt = linksOf(review, reviewNames(review));
	const route = routeIn(review, linked.first);
	const [start, middle, end] = [0, 1, 2].map((step) => linksAt(route, step));
	expect(start?.led).toBeUndefined();
	expect(start?.others.map(({ sentence }) => sentence)).toEqual([
		"first.ts imports changed.ts (added).",
	]);
	expect(middle?.led?.sentence).toBe("first.ts imports changed.ts (added).");
	expect(middle?.others.map(({ sentence }) => sentence)).toEqual([
		"changed.test.ts imports changed.ts.",
	]);
	expect(end?.led?.sentence).toBe("changed.test.ts imports changed.ts.");
	expect(end?.others).toEqual([]);
});

test("C6 a dependence between subsystems is said only of a sure link that is still there", () => {
	const made = madeUpReview();
	const kept = importOf("kept", "file_a", "file_same", [onLine("old"), onLine("new")]);
	const edges = [
		kept,
		{ ...kept, id: "removed", anchors: [onLine("old")] },
		{ ...kept, id: "guess", status: "candidate" as const },
		importOf("shared", "file_a", "file_shared"),
		{
			...kept,
			id: "nowhere",
			status: "unresolved" as const,
			target: { kind: "unresolved" as const, reference: "./gone" },
		},
	];
	const review = { ...made, manifest: { ...made.manifest, edges } };
	const path: ReviewPath = {
		id: "path_1",
		question: "Why?",
		origin: "authored",
		stops: [{ fileId: "file_a", anchor: anchorAt("file_a"), reason: "It starts here." }],
		edgeIds: edges.map(({ id }) => id),
	};
	const { others } = linksOf(review, reviewNames(review))(path, 0);
	expect(others.map(({ sentence, dependence }) => [sentence, dependence])).toEqual([
		["a.ts imports same.ts.", "One depends on Three."],
		["a.ts imports same.ts (removed).", undefined],
		["a.ts imports same.ts (not confirmed).", undefined],
		["a.ts imports s.ts.", undefined],
		["a.ts imports ./gone.", undefined],
	]);
});

test("C6 a route made by hand claims no link that didn't lead to a stop, and none twice", () => {
	const made = madeUpReview();
	const near = { fileId: "file_near", path: "near.ts", blob: "8".repeat(40), ownerIds: ["sub_1"] };
	const edges = [
		importOf("same", "file_a", "file_same"),
		importOf("elsewhere", "file_shared", "file_same"),
		importOf("free", "file_a", "file_free"),
		importOf("near", "file_a", near.fileId),
	];
	const unchangedFiles = [...made.manifest.unchangedFiles, near];
	const review = { ...made, manifest: { ...made.manifest, unchangedFiles, edges } };
	const path: ReviewPath = {
		id: "path_1",
		question: "Why?",
		origin: "authored",
		stops: ["file_a", "file_free", "file_same"].map((fileId) => ({
			fileId,
			anchor: anchorAt(fileId),
			reason: "It comes next.",
		})),
		edgeIds: ["same", "elsewhere", "free", "free", "near"],
	};
	const linksAt = linksOf(review, reviewNames(review));
	const idsAt = (step: number) => {
		const { led, others } = linksAt(path, step);
		return [led?.edge.id, others.map(({ edge }) => edge.id)];
	};
	// The link in the step's place ends at another file, or comes from one the route never was at.
	expect(idsAt(1)).toEqual([undefined, ["free"]]);
	expect(idsAt(2)).toEqual([undefined, ["same", "elsewhere"]]);
	// Two files of one subsystem say nothing of how subsystems depend on each other.
	const inside = linksAt(path, 0).others.find(({ edge }) => edge.id === "near");
	expect(inside?.sentence).toBe("a.ts imports near.ts.");
	expect(inside?.dependence).toBeUndefined();
});

test("C7 every gap is at its stop, under its route or said once for the review", async () => {
	const review = await locally(await linkedReview());

	expect(gapsAt(review, `route_${linked.first}`, files.changed).map(({ text }) => text)).toEqual([
		"The analysis isn't sure that src/changed.ts imports src/lost.ts.",
	]);
	expect(all(review).filter(isOnce)).toHaveLength(3);
	expect(hasUnanalyzed(review)).toBe(true);
	expect(shown(review, review).filter(isOnce)).toEqual([]);

	// With no test, a file of the route that wasn't read whole, and as many links as a review holds.
	const poor = await linkedWith(({ unchangedFiles, edges, coverage }) => ({
		edges: [
			...edges.filter(({ id }) => id !== "edge_test"),
			...Array.from({ length: UNCHANGED_LIMIT }, (_, index) =>
				importOf(`edge_${index}`, linked.test, unchangedFiles[0]?.fileId ?? ""),
			),
		],
		coverage: coverage.map((record) =>
			record.scope.kind === "file" && record.scope.fileId === files.changed
				? {
						...record,
						capabilities: {
							...record.capabilities,
							semantics: { status: "partial", reason: "It has an error." },
						},
					}
				: record,
		),
	}));
	const expected = all(poor).filter((gap) => !isOnce(gap));
	expect(new Set(expected.map(({ kind }) => kind))).toEqual(
		new Set(["unknown-link", "not-analyzed", "link-limit", "no-check-found"]),
	);
	expect(new Set(shown(poor, poor))).toEqual(new Set(expected));

	const sure = await linkedWith(({ edges }) => ({
		edges: edges.filter(({ id }) => id !== "edge_unsure"),
		coverage: [],
	}));
	expect(hasUnanalyzed(sure)).toBe(false);
	expect(all(sure)).toEqual([]);
});

test("C8 a route's progress leaves out its unchanged files", async () => {
	const review = await locally(await linkedReview());
	const route = routeIn(review, linked.first);
	const progress = (...marked: Array<string>) =>
		progressOf(review.manifest.files, route, new Set(marked));
	expect(route.stops).toHaveLength(3);
	expect(progress()).toEqual({ done: 0, total: 2, outside: 4 });
	expect(isFinished(progress(linked.first))).toBe(false);
	expect(progress(linked.first, files.changed)).toEqual({ done: 2, total: 2, outside: 4 });
	expect(isFinished(progress(linked.first, files.changed))).toBe(true);
	expect(progress(linked.first, files.changed, files.lost).outside).toBe(3);
	expect(isFinished({ done: 0, total: 0, outside: 2 })).toBe(false);
});

test("C9 a finished route says how many changed files are left outside it", () => {
	const done = "Every changed file on this route is reviewed.";
	expect(finishedText(0)).toBe(done);
	expect(finishedText(1)).toBe(`${done} 1 changed file outside it isn't reviewed.`);
	expect(finishedText(4)).toBe(`${done} 4 changed files outside it aren't reviewed.`);
});

test("C11 a shared file opens at the chosen route's line, or at none", async () => {
	const review = await locally(await linkedReview());
	const opened = (pathId: string | undefined, view: "plan" | "tree" = "plan") =>
		openingOf(view, review, files.changed, { pathId });
	for (const [start, line] of [
		[linked.first, { side: "new", number: 1 }],
		[linked.second, { side: "new", number: 4 }],
		[linked.third, undefined],
	] as const) {
		const pathId = `route_${start}`;
		expect(opened(pathId)).toStrictEqual({
			pathId,
			fileId: files.changed,
			line,
			anchorId: undefined,
		});
	}
	expect(opened(undefined).pathId).toBe(`route_${linked.first}`);
	expect(opened(`route_${linked.second}`, "tree")).toStrictEqual({
		fileId: files.changed,
		line: undefined,
		anchorId: undefined,
	});
});

test("C11 a step on another revision opens with no line", async () => {
	const review = await locally(await linkedReview());
	const route = routeIn(review, linked.first);
	const [, stop] = route.stops;
	if (stop === undefined) {
		throw new Error("The route has one stop.");
	}
	const moved = { ...stop, anchor: { ...stop.anchor, blob: "9".repeat(40) } };
	expect(placeOf(review.manifest.files, route, stop).line).toBeDefined();
	expect(placeOf(review.manifest.files, route, moved).line).toBeUndefined();
});

test("C11 a route that stops twice at a file is at the step with the open line", () => {
	const path: ReviewPath = {
		id: "path_1",
		question: "Why?",
		origin: "authored",
		stops: [stopAt(4), stopAt(9)],
		edgeIds: [],
	};
	expect(stepAt(path, "file_a", { side: "new", number: 9 })).toBe(1);
	expect(stepAt(path, "file_a", { side: "old", number: 9 })).toBe(0);
	expect(stepAt(path, "file_a", undefined)).toBe(0);
	expect(stepAt(path, "file_b", undefined)).toBeUndefined();
	expect(stepAt(path, undefined, undefined)).toBeUndefined();
});

test("C11 Plan goes on with the chosen route's files first", async () => {
	const review = await locally(await linkedReview());
	const chosen = orderOf("plan", review, `route_${linked.second}`);
	expect(chosen.slice(0, 3)).toEqual([linked.second, files.changed, linked.first]);
	expect([...chosen].sort()).toEqual([...orderOf("plan", review)].sort());
	expect(orderOf("tree", review, `route_${linked.second}`)).toEqual(orderOf("tree", review));
});

test("earlier: C13 a step says which check reports a finding on its file", () => {
	const made = madeUpReview();
	const review = withRoutes({
		...made,
		paths: [],
		manifest: { ...made.manifest, edges: [importOf("link", "file_a", "file_shared")] },
		checks: [
			{
				id: "check_1",
				name: "Made-up check",
				result: "failed",
				revision: made.manifest.comparison.head,
				output: "",
				completedAt: "2026-01-05T10:00:00Z",
				evidenceIds: ["ev_two"],
			},
		],
	});
	const reasons = routeIn(review, "file_a").stops.map(({ reason }) => reason);
	expect(reasons).toHaveLength(2);
	expect(reasons.every((reason) => reason.includes("“Made-up check”"))).toBe(true);
});

test("earlier: C13 a link to a file with several owners names no subsystem for it", () => {
	const made = madeUpReview();
	// The owner of `file_same` isn't the first one of `file_shared`, so naming that one would show.
	const edges = [importOf("link", "file_same", "file_shared")];
	const path: ReviewPath = {
		id: "path_1",
		question: "Why?",
		origin: "authored",
		stops: [{ fileId: "file_shared", anchor: anchorAt("file_shared"), reason: "It starts here." }],
		edgeIds: ["link"],
	};
	const review = { ...made, manifest: { ...made.manifest, edges } };
	const { others } = linksOf(review, reviewNames(review))(path, 0);
	expect(others.map(({ sentence, dependence }) => [sentence, dependence])).toEqual([
		["same.ts imports s.ts.", undefined],
	]);
});
