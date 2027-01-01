import { expect, test } from "vitest";

import { browserLock } from "../apps/web/app/review/browser-store";
import { fixtureReviews } from "../apps/web/app/review/fixture-provider";
import { reviewNames } from "../apps/web/app/review/map-text";
import type { Review } from "../apps/web/app/review/provider";
import { linksOf } from "../apps/web/app/review/routes";
import { memoryStorage } from "../apps/web/app/review/test-support";
import type { ReviewPath } from "../packages/contracts/src/index";
import { changedEdges } from "../packages/graph/src/index";
import { fixtureNames } from "../packages/replay/src/index";
import { edgesAt, layoutTerrain } from "../packages/terrain/src/index";

// What Plan says of the recorded reviews' routes. It is here, and not beside its code, since
// Turborepo would miss a changed fixture there. A test's number is the criterion's in the plan.

const open = (name: string): Promise<Review> =>
	fixtureReviews(memoryStorage, browserLock(undefined)).open(name);

const linksIn = (review: Review) => {
	const linksAt = linksOf(review, reviewNames(review));
	return (route: ReviewPath, step: number) => {
		const { led, others } = linksAt(route, step);
		return [...(led ? [led] : []), ...others];
	};
};

test("a recorded review has its own routes first and as teaching ones, and a commit has none", async () => {
	const review = await open("pr-482");
	expect(review.paths.map(({ id }) => id)).toHaveLength(5);
	expect(review.paths[0]?.id).toBe("path_retry");
	expect([...(review.teaching ?? [])]).toEqual(["path_retry"]);
	const commit = review.commits?.[0];
	const provider = fixtureReviews(memoryStorage, browserLock(undefined));
	const onCommit = await provider.open("pr-482", commit?.comparisonId);
	expect(onCommit.manifest).not.toBe(onCommit.full);
	expect(onCommit.paths).toEqual([]);
});

test("C5 Execution depends on Storage at both ends of the step, and on the map", async () => {
	const review = await open("pr-482");
	const { manifest } = review;
	const route = review.paths.find(({ id }) => id === "route_file_notify");
	if (route === undefined) {
		throw new Error("No route starts at notify.ts.");
	}
	const linksAt = linksIn(review);
	const edges = changedEdges(manifest);
	const layout = layoutTerrain(manifest);
	for (const fileId of ["file_scheduler", "file_database"]) {
		const step = route.stops.findIndex((stop) => stop.fileId === fileId);
		const link = linksAt(route, step).find(({ edge }) => edge.id === "edge_scheduler_database");
		expect(link?.edge).toMatchObject({
			sourceFileId: "file_scheduler",
			target: { kind: "file", fileId: "file_database" },
		});
		expect(link?.sentence).toMatch(/^scheduler\.ts imports database\.ts/);
		expect(link?.dependence).toBe("Execution depends on Storage.");

		const drawn = edgesAt(layout, edges, "file", fileId).edges.flatMap(({ pairs }) => pairs);
		expect(drawn.find(({ edgeId }) => edgeId === "edge_scheduler_database")).toMatchObject({
			sourceFileId: "file_scheduler",
			targetFileId: "file_database",
		});
	}
});

test.each(fixtureNames)(
	"C6 every link that %s states is an edge of its manifest, the same way around",
	async (name) => {
		const review = await open(name);
		const linksAt = linksIn(review);
		const edges = new Map(review.manifest.edges.map((edge) => [edge.id, edge]));
		const names = reviewNames(review);
		let count = 0;
		for (const route of review.paths) {
			for (const [step, { fileId }] of route.stops.entries()) {
				for (const { edge, sentence } of linksAt(route, step)) {
					const { sourceFileId, target } = edges.get(edge.id) ?? {};
					expect(edge).toMatchObject({ sourceFileId, target });
					const end = target?.kind === "file" ? target.fileId : "";
					expect([sourceFileId, end]).toContain(fileId);
					expect(sentence.startsWith(`${names.get(sourceFileId ?? "")} `)).toBe(true);
					expect(sentence).toContain(` ${names.get(end)}`);
					count += 1;
				}
			}
		}
		// The recorded route of scale/patterns has no link, and states none.
		expect(count > 0).toBe(review.paths.some(({ edgeIds }) => edgeIds.length > 0));
	},
);

test("C6 two stops in a row with no edge between them show none", async () => {
	const review = await open("pr-482");
	const [route] = review.paths;
	if (route === undefined) {
		throw new Error("The review has no route.");
	}
	// Both are reached from the first stop, and neither links to the other.
	const [, second, third] = route.stops.map(({ fileId }) => fileId);
	const linksAt = linksIn(review);
	for (const step of [1, 2]) {
		for (const { edge } of linksAt(route, step)) {
			const ends = new Set([
				edge.sourceFileId,
				edge.target.kind === "file" ? edge.target.fileId : "",
			]);
			expect(ends.has(second ?? "") && ends.has(third ?? "")).toBe(false);
		}
	}
});
