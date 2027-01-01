import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { IncompatibleSchemaVersionError, validate } from "../packages/contracts/src/index";
import type { RecordName, SnapshotManifest } from "../packages/contracts/src/index";
import { fixtureNames, fixtureProvider, openFixture } from "../packages/replay/src/index";
import type { FixtureName, FixtureProvider } from "../packages/replay/src/index";
import { files as anchorsFiles } from "../packages/replay/src/recorded/anchors";
import { files as patternsFiles } from "../packages/replay/src/recorded/patterns";
import { files as pr482Files } from "../packages/replay/src/recorded/pr-482";
import { applyBatch, isActive, undoBatch } from "../packages/review/src/index";
import type { Expected } from "./fixtures/project";
import { filesOf, marksOf, patternsOf, replay, requestOf, resolvedIn } from "./replay";

const folderOf = (name: FixtureName): string => join(import.meta.dirname, "../fixtures", name);

/** A fixture's files on disk but for `expected.json`, which no client is given. */
function recordedFiles(name: FixtureName): Record<string, string> {
	const folder = folderOf(name);
	const paths = readdirSync(folder, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1))
		.filter((path) => path !== "expected.json");
	return Object.fromEntries(paths.map((path) => [path, readFileSync(join(folder, path), "utf8")]));
}

const expectedOf = (name: FixtureName): Expected =>
	JSON.parse(readFileSync(join(folderOf(name), "expected.json"), "utf8"));

/** The provider's documents, each with its record. */
function documentsOf({ review }: FixtureProvider): Array<[RecordName, object]> {
	return [
		["snapshot-manifest", review.manifest],
		...review.commitManifests.map((document): [RecordName, object] => [
			"snapshot-manifest",
			document,
		]),
		...(review.pullRequest
			? [["pull-request", review.pullRequest] satisfies [RecordName, object]]
			: []),
		...(review.commits ?? []).map((document): [RecordName, object] => ["commit", document]),
		...review.checks.map((document): [RecordName, object] => ["check-run", document]),
		...review.evidence.map((document): [RecordName, object] => ["evidence", document]),
		...review.behaviorChanges.map((document): [RecordName, object] => [
			"behavior-change",
			document,
		]),
		...review.patterns.map((document): [RecordName, object] => ["pattern", document]),
		...review.paths.map((document): [RecordName, object] => ["review-path", document]),
		...review.marks.map((document): [RecordName, object] => ["review-mark", document]),
	];
}

test.each(fixtureNames)("%s is served as contract records", async (name) => {
	const documents = documentsOf(await openFixture(name));
	expect(documents.length).toBeGreaterThan(1);
	for (const [record, document] of documents) {
		expect(validate(record, document)).toEqual({ ok: true, value: document });
	}
});

/** What a client's bundle holds. A glob that matches nothing gives an empty map and no error. */
const bundled: Record<FixtureName, Record<string, string>> = {
	"pr-482": pr482Files,
	"scale/anchors": anchorsFiles,
	"scale/patterns": patternsFiles,
};

const byContent = (documents: Array<object>): Array<string> =>
	documents.map((document) => JSON.stringify(document)).sort();

test.each(fixtureNames)("%s reaches a client with every file but expected.json", async (name) => {
	const paths = Object.keys(recordedFiles(name));
	expect(Object.keys(bundled[name]).sort()).toEqual(paths.map((path) => `./${path}`).sort());

	const provider = await openFixture(name);
	const { commitManifests, manifest } = provider.review;
	const { files, unchangedFiles } = manifest;
	const served = new Map<string, unknown>();
	for (const { oldPath, oldBlob, newPath, newBlob } of files) {
		served.set(`source/base/${oldPath}`, await provider.text(oldBlob ?? ""));
		served.set(`source/head/${newPath}`, await provider.text(newBlob ?? ""));
	}
	for (const { path, blob } of unchangedFiles) {
		served.set(`source/head/${path}`, await provider.text(blob));
	}
	const blobs = new Set(files.map(({ newBlob }) => newBlob));
	for (const { comparison, files: changed } of commitManifests) {
		// A text the whole pull request ends with isn't recorded again.
		for (const { newBlob, newPath } of changed.filter((file) => !blobs.has(file.newBlob))) {
			served.set(`source/commit/${comparison.id}/${newPath}`, await provider.text(newBlob ?? ""));
		}
	}
	const texts = [...served].filter(([, text]) => text !== undefined);

	const onDisk = Object.entries(recordedFiles(name));
	const sources = onDisk.filter(([path]) => path.startsWith("source/"));
	expect(new Map(texts)).toEqual(new Map(sources));
	expect(byContent(documentsOf(provider).map(([, document]) => document))).toEqual(
		byContent(
			onDisk
				.filter(([path]) => !path.startsWith("source/"))
				.map(([, text]) => JSON.parse(text) as object),
		),
	);
});

test.each(fixtureNames)("%s replays to its expected.json", async (name) => {
	expect(await replay(await openFixture(name))).toEqual(expectedOf(name));
});

test("#482 replays to 6 systems, 8 of 21 subsystems, 18 files and 3 findings", async () => {
	const { counts, findings } = await replay(await openFixture("pr-482"));
	expect(counts).toEqual({
		systems: 6,
		subsystems: 21,
		touchedSubsystems: 8,
		files: 18,
		unchangedFiles: 0,
		findings: 3,
	});
	expect(new Set(findings.map((finding) => finding.evidenceId)).size).toBe(3);
});

test("#482 replays one import from scheduler.ts to database.ts, and none back", async () => {
	const provider = await openFixture("pr-482");
	const { edges, subsystems, systems } = provider.review.manifest;
	const idOf = new Map((await filesOf(provider)).map((file) => [file.newPath, file.fileId]));
	const scheduler = idOf.get("src/execution/scheduler.ts");
	const database = idOf.get("src/storage/database.ts");
	const between = (source?: string, target?: string) =>
		edges.filter(
			(edge) =>
				edge.sourceFileId === source &&
				edge.target.kind === "file" &&
				edge.target.fileId === target,
		);
	const forward = between(scheduler, database);
	expect(forward).toMatchObject([{ kind: "imports", status: "resolved" }]);
	expect(between(database, scheduler)).toEqual([]);

	const nameOf = new Map([...systems, ...subsystems].map(({ id, name }) => [id, name]));
	const rows = (await replay(provider)).edges;
	const named = (level: keyof Expected["edges"], edgeId?: string) =>
		rows[level]
			.filter((row) => edgeId === undefined || row.fileEdgeIds.includes(edgeId))
			.map((row) => `${nameOf.get(row.sourceId)} → ${nameOf.get(row.targetId)}`);
	expect(named("subsystem", forward[0]?.id)).toEqual(["Execution → Storage"]);
	expect(named("system", forward[0]?.id)).toEqual(["Core Engine → Data Layer"]);
	expect(named("subsystem")).not.toContain("Storage → Execution");
	expect(named("system")).not.toContain("Data Layer → Core Engine");
});

test("the #415 equivalent replays to 340 files and groups of 131 and 33", async () => {
	const provider = await openFixture("scale/patterns");
	const files = await filesOf(provider);
	expect(new Set(files.map((file) => file.fileId)).size).toBe(340);
	expect(new Set(files.map((file) => file.newPath)).size).toBe(340);

	const patterns = await patternsOf(provider);
	expect(patterns.map((pattern) => pattern.matches.length)).toEqual([131, 33]);
	expect(
		patterns.map((pattern) => pattern.exceptions.map((exception) => exception.fileId)),
	).toEqual([[], ["file_page_012", "file_page_027"]]);
	const grouped = patterns.flatMap((pattern) => pattern.matches.map((match) => match.fileId));
	expect(grouped).not.toContain("file_page_012");
	expect(grouped).not.toContain("file_page_027");
	// The recorded patterns are what the rules find, field by field.
	expect(patterns).toEqual(provider.review.patterns);
});

/** What finding the groups of 340 files may take. It took 4 to 8 ms when this was set. */
const PATTERNS_BUDGET_MS = 250;

test("the #415 equivalent's groups are found within their time budget", async () => {
	const provider = await openFixture("scale/patterns");
	const times: Array<number> = [];
	for (let run = 0; run < 5; run += 1) {
		const start = performance.now();
		await patternsOf(provider);
		times.push(performance.now() - start);
	}
	// The fastest run, since a busy machine only ever adds to one.
	expect(Math.min(...times)).toBeLessThan(PATTERNS_BUDGET_MS);
});

test("the #415 equivalent's batch adds 130 marks, and its undo leaves the manual one", async () => {
	const provider = await openFixture("scale/patterns");
	const files = await filesOf(provider);
	const [pattern] = await patternsOf(provider);
	const [manual] = provider.review.marks;
	if (pattern === undefined || manual === undefined) {
		throw new Error("The fixture has no pattern or no mark.");
	}
	const { comparisonId, manifestDigest } = pattern;
	const active = async () => (await marksOf(provider, manual)).filter(isActive);
	expect(await active()).toEqual([manual]);

	const batchId = "batch_1";
	const batch = await applyBatch(
		{ ...requestOf(manual, "op_batch"), batchId, manifestDigest },
		{ pattern, files },
		provider,
	);
	expect(batch.ok && batch.inserted).toHaveLength(130);
	expect(await active()).toHaveLength(131);

	await undoBatch({ ...requestOf(manual, "op_undo"), batchId, comparisonId }, provider);
	expect(await active()).toEqual([manual]);
});

test.each([
	["pr-482", 9],
	["scale/anchors", 4],
] as const)(
	"an anchor whose digest matches nowhere is obsolete at the same line: %s",
	async (name, count) => {
		const provider = await openFixture(name);
		const { manifest, evidence, behaviorChanges } = provider.review;
		const anchors = [...manifest.edges, ...evidence, ...behaviorChanges].flatMap(
			(document) => document.anchors,
		);
		expect(anchors).toHaveLength(count);
		for (const anchor of anchors) {
			expect((await resolvedIn(provider, anchor)).state).toBe("current");
			const contextDigest = `sha256:${"0".repeat(64)}`;
			const moved = { ...anchor, target: { ...anchor.target, contextDigest } };
			expect(await resolvedIn(provider, moved)).toEqual({ ...moved, state: "obsolete" });
		}
	},
);

/** A fixture's files with its manifest's fields replaced. */
function withManifest(name: FixtureName, fields: Partial<SnapshotManifest>) {
	const files = recordedFiles(name);
	const path = "snapshot-manifest.json";
	return { ...files, [path]: JSON.stringify({ ...JSON.parse(files[path] ?? ""), ...fields }) };
}

test.each([
	["1.0.0", "Run the analysis again"],
	["99.0.0", "Update Mergemap to open it."],
])("a fixture from contract version %s gets the version diagnostic", (schemaVersion, advice) => {
	const open = () => fixtureProvider(withManifest("pr-482", { schemaVersion }));
	expect(open).toThrow(IncompatibleSchemaVersionError);
	expect(open).toThrow(`This snapshot uses contract version ${schemaVersion}`);
	expect(open).toThrow(advice);
});

/** The provider with one changed path missing from what it lists. */
const without = (provider: FixtureProvider, left: string): FixtureProvider => ({
	...provider,
	changes: async (comparison) =>
		(await provider.changes(comparison)).filter((change) => change.newPath !== left),
});

test.each(fixtureNames)("%s no longer replays with a changed path left out", async (name) => {
	const all = (await filesOf(await openFixture(name))).map((file) => file.newPath ?? "");
	// Every path of a small fixture, and the first, a middle and the last of the 340.
	const left = all.length < 50 ? all : [0, 170, 339].map((index) => all[index] ?? "");
	const expected = expectedOf(name);
	for (const path of left) {
		const result = await replay(without(await openFixture(name), path));
		expect(result, path).not.toEqual(expected);
		expect(result.counts.files, path).toBe(expected.counts.files - 1);
	}
});

test("a client's marks never reach another client of the same fixture", async () => {
	const [mine, theirs] = [await openFixture("scale/patterns"), await openFixture("scale/patterns")];
	const [manual] = mine.review.marks;
	if (manual === undefined) {
		throw new Error("The fixture has no mark.");
	}
	await mine.transaction(manual, (marks) => marks.put([{ ...manual, fileId: "file_page_001" }]));

	expect(await marksOf(mine, manual)).toHaveLength(2);
	expect(await marksOf(theirs, manual)).toEqual([manual]);
	expect(mine.review.marks).toEqual([manual]);
});

test("a provider refuses a comparison, a revision or a path it doesn't record", async () => {
	const provider = await openFixture("pr-482");
	const { comparison } = provider.review.manifest;
	const path = "src/execution/backoff.ts";

	for (const side of ["base", "head"] as const) {
		const other = { ...comparison, [side]: "f".repeat(40) };
		await expect(provider.changes(other)).rejects.toThrow(
			`This fixture records cmp_482, and has no comparison of ${other.base} and ${other.head}.`,
		);
	}
	await expect(provider.identify("main", path)).rejects.toThrow(
		`This fixture has no file ${path} at revision main.`,
	);
	// The head adds this file, so the base doesn't have it.
	expect(await provider.identify(comparison.head, path)).toEqual({
		fileId: "file_backoff",
		ownerIds: ["sub_execution"],
	});
	await expect(provider.identify(comparison.base, path)).rejects.toThrow("has no file");
	expect(await provider.text("0".repeat(40))).toBeUndefined();
});

test("a provider gives each changed path without saying which file it is", async () => {
	// Only `identify` says that, as a live provider does, so a client can't skip the call here.
	const provider = await openFixture("pr-482");
	const { comparison, files } = provider.review.manifest;
	const changes = await provider.changes(comparison);

	expect(changes.map((change) => change.newPath)).toEqual(files.map((file) => file.newPath));
	for (const change of changes) {
		expect(change).not.toHaveProperty("fileId");
		expect(change).not.toHaveProperty("ownerIds");
	}
});

test("a provider gives the text of a file the comparison leaves as it is", async () => {
	const files = recordedFiles("scale/anchors");
	const [unchanged] = fixtureProvider(files).review.manifest.unchangedFiles;
	if (unchanged === undefined) {
		throw new Error("The fixture has no unchanged file.");
	}
	const text = "export const maxStops = 40;\n";
	const provider = fixtureProvider({ ...files, [`source/head/${unchanged.path}`]: text });

	expect(await provider.text(unchanged.blob)).toBe(text);
});

test("a provider finds a renamed file by its old path at the base and its new one at the head", async () => {
	const recorded = await openFixture("scale/anchors");
	const [file] = recorded.review.manifest.files;
	const [unchanged] = recorded.review.manifest.unchangedFiles;
	if (file === undefined || unchanged === undefined) {
		throw new Error("The fixture has no changed file or no unchanged one.");
	}
	const renamed = { ...file, status: "renamed" as const, oldPath: "old/name.ts" };
	const provider = fixtureProvider(withManifest("scale/anchors", { files: [renamed] }));
	const { base, head } = provider.review.manifest.comparison;
	const identity = { fileId: file.fileId, ownerIds: file.ownerIds };

	expect(await provider.identify(base, "old/name.ts")).toEqual(identity);
	expect(await provider.identify(head, file.newPath ?? "")).toEqual(identity);
	await expect(provider.identify(base, file.newPath ?? "")).rejects.toThrow("has no file");
	await expect(provider.identify(head, "old/name.ts")).rejects.toThrow("has no file");
	for (const revision of [base, head]) {
		expect(await provider.identify(revision, unchanged.path ?? "")).toEqual({
			fileId: unchanged.fileId,
			ownerIds: unchanged.ownerIds,
		});
	}
});

test("a fixture with a document missing, malformed or refused by the contract doesn't open", () => {
	const files = recordedFiles("pr-482");
	const evidence = "evidence/ev_race.json";
	expect(() => fixtureProvider({})).toThrow("This isn't a valid snapshot-manifest");
	expect(() => fixtureProvider({ ...files, [evidence]: "{" })).toThrow(
		"This isn't a valid evidence",
	);
	expect(() => fixtureProvider({ ...files, [evidence]: "{}" })).toThrow(
		"This isn't a valid evidence",
	);
});

test.each(["pr-1", "toString"])("there is no fixture %s to open", async (name) => {
	await expect(openFixture(name as FixtureName)).rejects.toThrow(
		`There is no fixture ${name}. The fixtures are pr-482, scale/anchors, scale/patterns.`,
	);
});
