import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import type { Evidence, FileChange } from "../packages/contracts/src/index";
import { fixtureNames, openFixture } from "../packages/replay/src/index";
import type { FixtureProvider } from "../packages/replay/src/index";
import {
	changedLinesOf,
	contextDigest,
	filePatch,
	locate,
	patchDigest,
	splitLines,
} from "../packages/review/src/index";
import { edited, problemsWith } from "./fixtures/planted";

const patchIn = (provider: FixtureProvider, file: FileChange) =>
	filePatch(file, provider.review.manifest.comparison.id, provider);

test("C2: all 18 files of #482 have a diff computed from their text", async () => {
	const provider = await openFixture("pr-482");
	const { files } = provider.review.manifest;
	expect(files).toHaveLength(18);
	for (const file of files) {
		const { content } = await patchIn(provider, file);
		expect(content, file.fileId).toMatchObject({
			kind: "hunks",
			hunks: expect.arrayContaining([expect.anything()]),
		});
	}
});

test.each(fixtureNames)(
	"C2: every patch digest of %s is the one patchDigest gives",
	async (name) => {
		const { files } = (await openFixture(name)).review.manifest;
		for (const file of files) {
			expect(file.patchDigest, file.fileId).toBe(await patchDigest(file));
		}
	},
);

test("C3: the files of the #415 equivalent with no text are inaccessible, and have no totals", async () => {
	const provider = await openFixture("scale/patterns");
	const { files } = provider.review.manifest;
	const patches = await Promise.all(files.map((file) => patchIn(provider, file)));
	const missing = patches.filter(({ content }) => content.kind === "unavailable");

	expect(missing).toHaveLength(174);
	expect(new Set(missing.map(({ content }) => JSON.stringify(content)))).toEqual(
		new Set([JSON.stringify({ kind: "unavailable", reason: "inaccessible" })]),
	);
	expect(files.filter(({ changedLines }) => changedLines === undefined)).toHaveLength(174);
});

test.each([
	["pr-482", 18],
	["scale/anchors", 2],
	["scale/patterns", 166],
] as const)("C4: the line totals of %s are its patches'", async (name, counted) => {
	const provider = await openFixture(name);
	const { files } = provider.review.manifest;
	for (const file of files) {
		expect(file.changedLines, file.fileId).toEqual(changedLinesOf(await patchIn(provider, file)));
	}
	expect(files.filter(({ changedLines }) => changedLines !== undefined)).toHaveLength(counted);
});

test("C4: a finding of #482 moved off its added line is reported", async () => {
	const root = join(import.meta.dirname, "..");
	const race = "fixtures/pr-482/evidence/ev_race.json";
	const source = "fixtures/pr-482/source/head/src/storage/database.ts";
	const lines = splitLines(readFileSync(join(root, source), "utf8"));
	const movedTo = async (line: number) => {
		const digest = await contextDigest(lines, line, line);
		const problems = await problemsWith({
			[race]: edited<Evidence>(({ anchors }) => {
				const target = { startLine: line, endLine: line, contextDigest: digest };
				Object.assign(anchors[0]?.target ?? {}, target);
			}),
		});
		return problems.filter(({ file }) => file === race);
	};

	expect(lines[42]).toBe("}\n");
	expect(await movedTo(43)).toEqual([
		{
			file: race,
			detail: "is a finding at file_database:43, which isn't a line the change adds",
		},
	]);
	expect(await movedTo(59)).toEqual([]);
});

test.each(["pr-482", "scale/anchors"] as const)(
	"every finding, behavior change and edge of %s with a line shows in its file's diff",
	async (name) => {
		const provider = await openFixture(name);
		const { manifest, evidence, behaviorChanges } = provider.review;
		const anchors = [...evidence, ...behaviorChanges, ...manifest.edges].flatMap(
			(record) => record.anchors,
		);
		expect(anchors.length).toBeGreaterThan(3);
		for (const anchor of anchors) {
			const file = manifest.files.find(({ fileId }) => fileId === anchor.fileId);
			if (file === undefined) {
				throw new Error(`${anchor.fileId} isn't a changed file.`);
			}
			expect(locate(await patchIn(provider, file), file, anchor)).toMatchObject({ at: "lines" });
		}
	},
);
