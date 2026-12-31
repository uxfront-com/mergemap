import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import { browserLock } from "../apps/web/app/review/browser-store";
import { fixtureReviews } from "../apps/web/app/review/fixture-provider";
import { countsOf, impactOf, sharedFiles } from "../apps/web/app/review/impact";
import type { Place } from "../apps/web/app/review/impact";
import type { Review } from "../apps/web/app/review/provider";
import { madeUpReview, memoryStorage } from "../apps/web/app/review/test-support";
import { fixtureNames } from "../packages/replay/src/index";
import type { FixtureName } from "../packages/replay/src/index";
import type { Expected } from "./fixtures/project";

const open = (name: FixtureName, comparisonId?: string): Promise<Review> =>
	fixtureReviews(memoryStorage, browserLock(undefined)).open(name, comparisonId);

const areasOf = ({ manifest }: Review): Array<Place> => [
	...manifest.systems.map(({ id, name }): Place => ({ kind: "system", id, name })),
	...manifest.subsystems.map(({ id, name }): Place => ({ kind: "subsystem", id, name })),
];

test.each(fixtureNames)("C3: every area of %s has its files and connections", async (name) => {
	const review = await open(name);
	const { manifest } = review;
	const expected = JSON.parse(
		readFileSync(`${import.meta.dirname}/../fixtures/${name}/expected.json`, "utf8"),
	) as Expected;
	const systemOf = new Map(manifest.subsystems.map(({ id, systemId }) => [id, systemId]));
	const areas = areasOf(review);
	expect(areas).toHaveLength(expected.counts.systems + expected.counts.subsystems);

	for (const area of areas) {
		const impact = impactOf(review, area);
		const ownerOf = (ownerIds: Array<string>) =>
			area.kind === "system" ? systemOf.get(ownerIds[0] ?? "") : ownerIds[0];
		expect(impact.fileIds, area.id).toEqual(
			manifest.files.flatMap(({ fileId, ownerIds }) =>
				ownerOf(ownerIds) === area.id ? [fileId] : [],
			),
		);
		expect(impact.subsystems.map(({ id }) => id)).toEqual(
			manifest.subsystems.flatMap(({ id, systemId }) => (systemId === area.id ? [id] : [])),
		);

		const edges = area.kind === "system" ? expected.edges.system : expected.edges.subsystem;
		const idsOf = (rows: typeof edges) => rows.flatMap(({ fileEdgeIds }) => fileEdgeIds).sort();
		const listed = (direction: "uses" | "used-by") =>
			impact.dependencies
				.filter((dependency) => dependency.direction === direction)
				.flatMap(({ connections }) => connections.map(({ id }) => id))
				.sort();
		const uses = edges.filter((e) => e.sourceId === area.id && e.targetId !== area.id);
		const usedBy = edges.filter((e) => e.targetId === area.id && e.sourceId !== area.id);
		expect(listed("uses"), area.id).toEqual(idsOf(uses));
		expect(listed("used-by"), area.id).toEqual(idsOf(usedBy));
		expect(impact.internal).toBe(
			idsOf(edges.filter((e) => e.sourceId === area.id && e.targetId === area.id)).length,
		);
		for (const { direction, other, connections } of impact.dependencies) {
			expect(connections.length).toBeGreaterThan(0);
			expect((direction === "uses" ? uses : usedBy).map((e) => e.targetId + e.sourceId)).toContain(
				direction === "uses" ? other.id + area.id : area.id + other.id,
			);
		}
	}
	const { systems, subsystems, touchedSubsystems, files, findings } = expected.counts;
	expect(countsOf(review)).toEqual({
		systems,
		subsystems,
		touched: touchedSubsystems,
		files,
		findings,
		unresolved: 0,
	});
	expect(sharedFiles(review)).toEqual([]);
});

test("C3: Execution reads its findings, its behavior and its connections in words", async () => {
	const review = await open("pr-482");
	const execution = { kind: "subsystem", id: "sub_execution", name: "Execution" } as const;
	const { findings, behavior, dependencies, internal } = impactOf(review, execution);
	expect(findings.map(({ id }) => id)).toEqual(["ev_cancel_check"]);
	expect(behavior.length).toBeGreaterThan(0);
	expect(dependencies.map(({ direction, other }) => `${direction} ${other.name}`)).toEqual([
		"uses Observability",
		"uses Queries",
		"uses Storage",
		"used-by Routing",
		"used-by Webhooks",
	]);
	expect(dependencies[2]?.connections).toEqual([
		{
			id: "edge_scheduler_database",
			sentence: "scheduler.ts imports database.ts (may be on the base too)",
		},
	]);
	expect(internal).toBe(5);
	const queries = impactOf(review, { kind: "subsystem", id: "sub_queries", name: "Queries" });
	expect(queries.behavior).toEqual([]);
});

test("at a commit, an area has the commit's files, and the whole review's findings", async () => {
	const review = await open("pr-482", "cmp_482_1");
	const execution = { kind: "subsystem", id: "sub_execution", name: "Execution" } as const;
	const impact = impactOf(review, execution);
	expect(impact.fileIds).toEqual([]);
	expect(impact.findings).toHaveLength(1);
	expect(impactOf(review, { kind: "subsystem", id: "sub_storage", name: "Storage" })).toMatchObject(
		{
			fileIds: ["file_database", "file_migration"],
			internal: 1,
		},
	);
});

test("a file with several owners, or none, is in no area, and is listed on its own", () => {
	const review = madeUpReview();
	const filesOf = (kind: "system" | "subsystem", id: string) =>
		impactOf(review, { kind, id, name: id }).fileIds;
	expect(filesOf("subsystem", "sub_1")).toEqual(["file_a"]);
	expect(filesOf("system", "sys_a")).toEqual(["file_a"]);
	expect(filesOf("system", "sys_b")).toEqual([]);
	expect(sharedFiles(review)).toEqual(["file_shared", "file_free"]);
});

const unchanged = (fileId: string, ownerIds: Array<string>) => ({
	fileId,
	path: `${fileId}.ts`,
	blob: "1".repeat(40),
	ownerIds,
});

test("C1: a file whose code stays the same is listed when its behavior changed and no one owns it", () => {
	const review = madeUpReview();
	const { manifest } = review;
	const [change] = review.behaviorChanges;
	if (change === undefined) {
		throw new Error("The made-up review has no behavior change.");
	}
	const shared = sharedFiles({
		manifest: {
			...manifest,
			unchangedFiles: [
				unchanged("file_loose", []),
				unchanged("file_quiet", []),
				unchanged("file_owned", ["sub_1"]),
			],
		},
		full: manifest,
		behaviorChanges: ["file_loose", "file_owned"].map((id) => ({
			...change,
			entity: { kind: "file", id },
		})),
	});
	expect(shared).toEqual(["file_shared", "file_free", "file_loose"]);
});
