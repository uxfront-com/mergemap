import { expect, test } from "vitest";

import { fixtureNames, openFixture } from "../packages/replay/src/index";
import { compareRevisions, filePatch } from "../packages/review/src/index";
import { commitProblems } from "./commits";
import type { CommitChange } from "./commits";

/** The commits of pr-482 as the replay serves them, each a copy a test may break. */
async function commitsOf482() {
	const fixture = await openFixture("pr-482");
	const { manifest, commits, commitManifests } = fixture.review;
	const changes = await Promise.all(
		(commits ?? []).map(async ({ comparisonId }): Promise<CommitChange> => {
			const own = commitManifests.find(({ comparison }) => comparison.id === comparisonId);
			if (own === undefined) {
				throw new Error(`${comparisonId} has no manifest.`);
			}
			const patches = own.files.map((file) => filePatch(file, comparisonId, fixture));
			return structuredClone({ manifest: own, patches: await Promise.all(patches) });
		}),
	);
	return { fixture, whole: manifest, commits: commits ?? [], changes };
}

test("T16: the commits of pr-482 keep each file's ID, and list no line twice", async () => {
	const { whole, changes } = await commitsOf482();
	expect(changes.map(({ manifest }) => manifest.files.length)).toEqual([2, 3, 3, 3, 3, 4, 1]);
	expect(new Set(changes.flatMap(({ manifest }) => manifest.files.map((f) => f.fileId))).size).toBe(
		whole.files.length,
	);
	expect(changes.flatMap(({ patches }) => patches).every((p) => p.content.kind === "hunks")).toBe(
		true,
	);
	expect(commitProblems(whole, changes)).toEqual([]);
});

test("T16: each commit's files come through the comparison like the whole review's", async () => {
	const { fixture, changes } = await commitsOf482();
	for (const { manifest } of changes) {
		const inventory = await compareRevisions(manifest.comparison, fixture);
		expect(inventory.files.map(({ fileId }) => fileId).sort()).toEqual(
			manifest.files.map(({ fileId }) => fileId).sort(),
		);
	}
});

/** The problems found once a test has changed the commits. */
async function planted(plant: (changes: Array<CommitChange>) => void): Promise<Array<string>> {
	const { whole, changes } = await commitsOf482();
	plant(changes);
	return commitProblems(whole, changes);
}

test("T16: a path with another ID, a line listed twice and a broken chain are each found", async () => {
	expect(
		await planted(([first]) => {
			const file = first?.manifest.files[0];
			Object.assign(file ?? {}, { fileId: "file_other" });
		}),
	).toContain(
		"cmp_482_1 gives src/storage/database.ts the ID file_other, and the review file_database",
	);
	expect(
		await planted(([first]) => {
			const content = first?.patches[0]?.content;
			if (content?.kind === "hunks" && content.hunks[0]) {
				content.hunks.push(content.hunks[0]);
			}
		}),
	).toContain("cmp_482_1 lists file_database:new-1 twice");
	expect(await planted((changes) => changes.splice(2, 1))).toEqual(
		expect.arrayContaining([
			expect.stringMatching(/^cmp_482_4 starts at .*, and the commit before it ended at/),
			"the commits leave file_scheduler at another blob than the head has",
		]),
	);
	expect(await planted((changes) => changes.splice(6, 1))).toContainEqual(
		expect.stringMatching(/^the last commit ends at/),
	);
});

test("only a review with single commits has them, and each has its pull request", async () => {
	for (const name of fixtureNames) {
		const { pullRequest, commits, checks } = (await openFixture(name)).review;
		expect(pullRequest?.title, name).toMatch(/\w/);
		expect(commits?.length ?? null, name).toBe(name === "pr-482" ? 7 : null);
		expect(checks, name).toHaveLength(name === "pr-482" ? 5 : 0);
	}
});
