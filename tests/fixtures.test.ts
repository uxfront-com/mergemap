import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { readSnapshotManifest } from "../packages/contracts/src/index";
import type {
	BehaviorChange,
	Evidence,
	Pattern,
	ReviewMark,
	ReviewPath,
	SnapshotManifest,
} from "../packages/contracts/src/index";
import type { Json } from "../packages/contracts/src/test-support";
import { contextDigest, splitLines } from "../packages/review/src/digest";
import { problems } from "./fixtures";
import { gitBlobId } from "./fixtures/digest";
import { generateFixtures } from "./fixtures/generate";
import { copyOfFixtures, edited, problemsWith } from "./fixtures/planted";
import type { Change, Edit } from "./fixtures/planted";
import { project } from "./fixtures/project";
import type { Documents, Expected, ExpectedEdge } from "./fixtures/project";

const root = join(import.meta.dirname, "..");

const flowkit = "fixtures/pr-482";
const anchorsCase = "fixtures/scale/anchors";
const patternsCase = "fixtures/scale/patterns";

const json = <T>(file: string): T => JSON.parse(readFileSync(join(root, file), "utf8")) as T;
const manifestOf = (fixture: string): SnapshotManifest =>
	readSnapshotManifest(json(`${fixture}/snapshot-manifest.json`));
const expectedOf = (fixture: string): Expected => json(`${fixture}/expected.json`);

test("the fixtures have no problem", async () => {
	expect(await problems(root)).toEqual([]);
});

test("#482 has 6 systems, 21 subsystems with 8 touched, 18 files and 3 findings", () => {
	const manifest = manifestOf(flowkit);
	expect(manifest.systems).toHaveLength(6);
	expect(manifest.subsystems).toHaveLength(21);
	expect(new Set(manifest.files.flatMap((file) => file.ownerIds)).size).toBe(8);
	expect(manifest.files).toHaveLength(18);
	expect(manifest.unchangedFiles).toEqual([]);
	expect(
		manifest.evidenceIds.map((id) => json<Evidence>(`${flowkit}/evidence/${id}.json`).kind),
	).toEqual(["check", "hypothesis", "rule"]);
	expect(expectedOf(flowkit).counts).toEqual({
		systems: 6,
		subsystems: 21,
		touchedSubsystems: 8,
		files: 18,
		unchangedFiles: 0,
		findings: 3,
	});
});

/** The projected edges that hold the import from scheduler.ts to database.ts. */
const holding = (rows: Array<ExpectedEdge>): Array<ExpectedEdge> =>
	rows.filter(({ fileEdgeIds }) => fileEdgeIds.includes("edge_scheduler_database"));

test("#482 has one import from scheduler.ts to database.ts, which projects in that direction", () => {
	const manifest = manifestOf(flowkit);
	const pathOf = new Map(manifest.files.map((file) => [file.fileId, file.newPath]));
	const between = (source: string, target: string) =>
		manifest.edges.filter(
			(edge) =>
				pathOf.get(edge.sourceFileId) === source &&
				edge.target.kind === "file" &&
				pathOf.get(edge.target.fileId) === target,
		);
	expect(between("src/execution/scheduler.ts", "src/storage/database.ts")).toMatchObject([
		{ id: "edge_scheduler_database", kind: "imports", status: "resolved" },
	]);
	expect(between("src/storage/database.ts", "src/execution/scheduler.ts")).toEqual([]);

	const nameOf = new Map(
		[...manifest.systems, ...manifest.subsystems].map(({ id, name }) => [id, name]),
	);
	const { edges } = expectedOf(flowkit);
	const named = (rows: Array<ExpectedEdge>) =>
		rows.map(({ sourceId, targetId }) => [nameOf.get(sourceId), nameOf.get(targetId)]);
	expect(named(holding(edges.subsystem))).toEqual([["Execution", "Storage"]]);
	expect(named(holding(edges.system))).toEqual([["Core Engine", "Data Layer"]]);
	expect(named(edges.subsystem)).not.toContainEqual(["Storage", "Execution"]);
	expect(named(edges.system)).not.toContainEqual(["Data Layer", "Core Engine"]);
});

test("the #46420 equivalent has 17 files, three behavior changes anchored in one and a finding in a second", () => {
	const manifest = manifestOf(anchorsCase);
	expect(manifest.files).toHaveLength(17);
	expect(manifest.unchangedFiles).toHaveLength(1);
	expect(expectedOf(anchorsCase).anchors).toEqual([
		{
			record: "behavior-change",
			id: "bc_arrival",
			fileId: "file_route_planner",
			side: "new",
			startLine: 82,
			endLine: 82,
		},
		{
			record: "behavior-change",
			id: "bc_capacity",
			fileId: "file_route_planner",
			side: "new",
			startLine: 76,
			endLine: 76,
		},
		{
			record: "behavior-change",
			id: "bc_order",
			fileId: "file_route_planner",
			side: "new",
			startLine: 147,
			endLine: 147,
		},
		{
			record: "evidence",
			id: "ev_stale_estimate",
			fileId: "file_status_feed",
			side: "new",
			startLine: 23,
			endLine: 23,
		},
	]);
	for (const id of ["bc_arrival", "bc_capacity", "bc_order"]) {
		expect(json<BehaviorChange>(`${anchorsCase}/behavior-change/${id}.json`).entity).toEqual({
			kind: "file",
			id: "file_route_planner",
		});
	}
});

test("the #46420 equivalent's unchanged file touches no subsystem, though it has one of its own", () => {
	const { files, unchangedFiles } = manifestOf(anchorsCase);
	expect(unchangedFiles.map((file) => file.ownerIds)).toEqual([["sub_vehicles"]]);
	expect(files.flatMap((file) => file.ownerIds)).not.toContain("sub_vehicles");
	expect(expectedOf(anchorsCase).counts).toMatchObject({ subsystems: 6, touchedSubsystems: 5 });
});

test("the #46420 equivalent has a behavior section the head removes", () => {
	expect(json<BehaviorChange>(`${anchorsCase}/behavior-change/bc_polling.json`)).toMatchObject({
		baseText: "A client asks for a parcel's status once a minute.",
		proposedText: null,
		anchors: [],
	});
});

test("the #415 equivalent has 340 files, groups of 131 and 33, and two near-matches in neither", () => {
	const { files } = manifestOf(patternsCase);
	expect(new Set(files.map((file) => file.fileId)).size).toBe(340);
	expect(new Set(files.map((file) => file.newPath)).size).toBe(340);

	const guideLinks = json<Pattern>(`${patternsCase}/pattern/insert-lines.json`);
	const indexLinks = json<Pattern>(`${patternsCase}/pattern/replace-text.json`);
	expect(guideLinks.matches).toHaveLength(131);
	expect(guideLinks.exceptions).toEqual([]);
	expect(indexLinks.matches).toHaveLength(33);
	expect(indexLinks.candidates).toHaveLength(35);
	expect(indexLinks.exceptions).toEqual([
		{ fileId: "file_page_012", reason: expect.stringMatching(/\w/) },
		{ fileId: "file_page_027", reason: expect.stringMatching(/\w/) },
	]);
	const matched = [...guideLinks.matches, ...indexLinks.matches].map((match) => match.fileId);
	expect(new Set(matched).size).toBe(164);
	expect(matched).not.toContain("file_page_012");
	expect(matched).not.toContain("file_page_027");
	expect(expectedOf(patternsCase).patterns).toEqual([
		{
			patternId: "cmp_patterns/insert-lines/0848c0a6cd4f",
			matches: 131,
			occurrences: 178,
			exceptionFileIds: [],
		},
		{
			patternId: "cmp_patterns/replace-text/9d73e3aea338",
			matches: 33,
			occurrences: 304,
			exceptionFileIds: ["file_page_012", "file_page_027"],
		},
	]);
});

test("the #415 equivalent's batch of 130 completes the group of 131, and its undo leaves the one manual mark", () => {
	const mark = json<ReviewMark>(`${patternsCase}/review-mark/file_output_042.json`);
	expect(mark.history).toEqual([
		{ kind: "marked", operationId: "op_1", actorId: "user_1", at: "2026-01-05T10:00:00Z" },
	]);
	const group = json<Pattern>(`${patternsCase}/pattern/insert-lines.json`).matches.map(
		(match) => match.fileId,
	);
	const { batch } = expectedOf(patternsCase);
	expect(batch).toMatchObject({
		patternId: "cmp_patterns/insert-lines/0848c0a6cd4f",
		manualMarkFileIds: ["file_output_042"],
		activeAfterBatch: 131,
		activeAfterUndoFileIds: ["file_output_042"],
	});
	expect(batch?.insertedFileIds).toHaveLength(130);
	expect([...(batch?.insertedFileIds ?? []), "file_output_042"].sort()).toEqual(group.sort());
	expect(expectedOf(flowkit).batch).toBeNull();
});

test("every line anchor in the fixtures carries a blob and a context digest", () => {
	const anchors = [flowkit, anchorsCase, patternsCase].flatMap((fixture) => [
		...manifestOf(fixture).edges.flatMap((edge) => edge.anchors),
		...expectedOf(fixture).anchors.flatMap(({ record, id }) =>
			record === "edge" ? [] : json<Evidence>(`${fixture}/${record}/${id}.json`).anchors,
		),
	]);
	expect(anchors).toHaveLength(13);
	for (const anchor of anchors) {
		expect(anchor).toMatchObject({
			blob: expect.stringMatching(/^[0-9a-f]{40}$/),
			target: { kind: "lines", contextDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) },
		});
	}
});

/** A fixture's manifest with no other document beside it. */
const alone = (manifest: SnapshotManifest): Documents => ({
	manifest,
	evidence: [],
	behaviorChanges: [],
	patterns: [],
	paths: [],
	marks: [],
});

test("an edge projects to no row without a resolved target, and to one row for each kind and status", () => {
	const manifest = manifestOf(flowkit);
	const [edge] = manifest.edges.filter(({ id }) => id === "edge_scheduler_database");
	if (edge === undefined) {
		throw new Error("The fixture has no edge from scheduler.ts to database.ts.");
	}
	manifest.edges = [
		{ ...edge, id: "edge_b" },
		{ ...edge, id: "edge_a" },
		{ ...edge, id: "edge_calls", kind: "calls" },
		{ ...edge, id: "edge_candidate", status: "candidate" },
		{ ...edge, id: "edge_lost", target: { kind: "unresolved", reference: "./missing" } },
	];
	const ends = { sourceId: "sys_core", targetId: "sys_data" };
	expect(project(alone(manifest)).edges.system).toEqual([
		{ ...ends, kind: "calls", status: "resolved", fileEdgeIds: ["edge_calls"] },
		{ ...ends, kind: "imports", status: "candidate", fileEdgeIds: ["edge_candidate"] },
		{ ...ends, kind: "imports", status: "resolved", fileEdgeIds: ["edge_a", "edge_b"] },
	]);
});

test("a batch counts a mark by its last event, and only one made by hand starts it", () => {
	const pattern = json<Pattern>(`${patternsCase}/pattern/insert-lines.json`);
	const byHand = json<ReviewMark>(`${patternsCase}/review-mark/file_output_042.json`);
	const [event] = byHand.history;
	if (event === undefined) {
		throw new Error("The fixture's mark has no event.");
	}
	const inBatch: ReviewMark = {
		...byHand,
		fileId: "file_output_007",
		history: [{ ...event, batchId: "batch_1" }],
	};
	const undone: ReviewMark = {
		...byHand,
		fileId: "file_output_008",
		history: [event, { ...event, kind: "unmarked" }],
	};
	const batchWith = (marks: Array<ReviewMark>) =>
		project({ ...alone(manifestOf(patternsCase)), patterns: [pattern], marks }).batch;

	const batch = batchWith([byHand, inBatch, undone]);
	expect(batch).toMatchObject({
		manualMarkFileIds: ["file_output_042"],
		activeAfterBatch: 131,
		activeAfterUndoFileIds: ["file_output_007", "file_output_042"],
	});
	expect(batch?.insertedFileIds).toHaveLength(129);
	expect(batch?.insertedFileIds).toContain("file_output_008");
	expect(batchWith([inBatch, undone])).toBeNull();
});

test("a file with two owners gives a row for each subsystem, and one row for a system they share", () => {
	const manifest = manifestOf(flowkit);
	manifest.edges = manifest.edges.filter(({ id }) => id === "edge_scheduler_database");
	for (const file of manifest.files.filter(({ fileId }) => fileId === "file_scheduler")) {
		file.ownerIds = ["sub_execution", "sub_triggers"];
	}
	const { subsystem, system } = project(alone(manifest)).edges;
	expect(subsystem.map(({ sourceId, targetId }) => [sourceId, targetId])).toEqual([
		["sub_execution", "sub_storage"],
		["sub_triggers", "sub_storage"],
	]);
	expect(system).toMatchObject([
		{ sourceId: "sys_core", targetId: "sys_data", fileEdgeIds: ["edge_scheduler_database"] },
	]);
});

test("the anchors are the line anchors, by ID, then record, then line", () => {
	const race = json<Evidence>(`${flowkit}/evidence/ev_race.json`);
	const [anchor] = race.anchors;
	if (anchor?.target.kind !== "lines") {
		throw new Error("The fixture's finding has no line anchor.");
	}
	const { target } = anchor;
	const at = (startLine: number) => ({ ...anchor, target: { ...target, startLine } });
	const onFile = { ...anchor, target: { kind: "file" as const } };
	const polling = json<BehaviorChange>(`${anchorsCase}/behavior-change/bc_polling.json`);
	const { anchors } = project({
		...alone({ ...manifestOf(flowkit), edges: [] }),
		evidence: [{ ...race, anchors: [at(9), onFile, at(4)] }],
		behaviorChanges: [{ ...polling, id: race.id, anchors: [at(30)] }],
	});
	expect(anchors.map(({ record, startLine }) => [record, startLine])).toEqual([
		["behavior-change", 30],
		["evidence", 4],
		["evidence", 9],
	]);
});

test("a finding is evidence the manifest lists", () => {
	const evidence = ["ev_race", "ev_boundary"].map((id) =>
		json<Evidence>(`${flowkit}/evidence/${id}.json`),
	);
	const manifest = { ...manifestOf(flowkit), evidenceIds: ["ev_race"] };
	expect(project({ ...alone(manifest), evidence }).findings).toEqual([
		{ evidenceId: "ev_race", kind: "hypothesis" },
	]);
});

test("the order of the patterns and their exceptions changes nothing", () => {
	const marked = json<Pattern>(`${patternsCase}/pattern/insert-lines.json`);
	const nearly = json<Pattern>(`${patternsCase}/pattern/replace-text.json`);
	const documents = {
		...alone(manifestOf(patternsCase)),
		marks: [json<ReviewMark>(`${patternsCase}/review-mark/file_output_042.json`)],
	};
	const reversed = { ...nearly, exceptions: [...nearly.exceptions].reverse() };
	const expected = expectedOf(patternsCase);
	expect(project({ ...documents, patterns: [reversed, marked] })).toEqual(expected);

	// The mark is in both patterns here, and the batch is over the first by ID.
	const later = { ...marked, id: "cmp_patterns/later" };
	expect(project({ ...documents, patterns: [later, marked] }).batch).toEqual(expected.batch);
});

test("the generator refuses an anchor in a file with no text, or past the text's last line", async () => {
	const copy = copyOfFixtures();
	const scheduler = join(copy, flowkit, "source/head/src/execution/scheduler.ts");
	writeFileSync(scheduler, "import a;\nimport b;\n");
	await expect(generateFixtures(copy)).rejects.toThrow(
		`${flowkit}/source/head/src/execution/scheduler.ts has 2 lines, and an anchor is at line 3.`,
	);
	rmSync(scheduler);
	await expect(generateFixtures(copy)).rejects.toThrow(
		`${flowkit}/source/head/src/execution/scheduler.ts isn't there.`,
	);
});

/** Fields planted in a document, with values its type may not allow. */
interface Planted {
	[field: string]: Json | undefined;
}

/** A JSON document with fields replaced. */
const withFields = (fields: Planted): Edit =>
	edited<Planted>((document) => Object.assign(document, fields));

const race = `${flowkit}/evidence/ev_race.json`;
const flowkitManifest = `${flowkit}/snapshot-manifest.json`;
const flowkitExpected = `${flowkit}/expected.json`;
const retryPath = `${flowkit}/review-path/path_retry.json`;
const executor = `${flowkit}/source/head/src/execution/executor.ts`;
const commitExecutor = `${flowkit}/source/commit/cmp_482_3/src/execution/executor.ts`;
const thirdCommit = `${flowkit}/snapshot-manifest/cmp_482_3.json`;
const cancelCheck = `${flowkit}/check-run/check_cancellation.json`;
const capacity = `${anchorsCase}/behavior-change/bc_capacity.json`;
const estimate = `${anchorsCase}/evidence/ev_stale_estimate.json`;
const polling = `${anchorsCase}/behavior-change/bc_polling.json`;
const patternsManifest = `${patternsCase}/snapshot-manifest.json`;
const guideLinks = `${patternsCase}/pattern/insert-lines.json`;
const mark = `${patternsCase}/review-mark/file_output_042.json`;
const basePage = `${patternsCase}/source/base/docs/reference/page-001.md`;
const otherBlob = "a".repeat(40);
const otherDigest = `sha256:${"0".repeat(64)}`;
// Joined at run time, so no line here has the shape of a credential.
const plantedToken = ["gh", "p_", "a".repeat(36)].join("");

/** The race finding's document, with an edit made to its one anchor. */
const raceAnchor = (fields: Planted, target: Planted = {}) => ({
	[race]: edited<Evidence>(({ anchors }) => {
		Object.assign(anchors[0] ?? {}, fields);
		Object.assign(anchors[0]?.target ?? {}, target);
	}),
});

const stale: [file: string, detail: string] = [
	flowkitExpected,
	"isn't what the fixture's documents give",
];
const staleBatch: [file: string, detail: string] = [
	`${patternsCase}/expected.json`,
	"isn't what the fixture's documents give",
];
const oldDatabaseBlob = manifestOf(flowkit).files.find(
	(file) => file.fileId === "file_database",
)?.oldBlob;
/** The first line `database.ts` doesn't have. */
const pastTheEnd =
	splitLines(readFileSync(join(root, flowkit, "source/head/src/storage/database.ts"), "utf8"))
		.length + 1;
const oldGeometryBlob = manifestOf(anchorsCase).files.find(
	(file) => file.fileId === "file_geometry",
)?.oldBlob;
const lastModule = manifestOf(patternsCase).files.at(-1);

const plantedProblems: Array<{
	name: string;
	changes: Record<string, Change>;
	/** Each problem's file, and a part of its detail. */
	expected: Array<[file: string, detail: string]>;
}> = [
	{
		name: "a document that matches no record",
		changes: { [`${flowkit}/widget/x.json`]: "{}", [`${flowkit}/widget.json`]: "{}" },
		expected: [
			[`${flowkit}/widget.json`, "matches no record of the contract"],
			[`${flowkit}/widget/x.json`, "matches no record of the contract"],
		],
	},
	{
		name: "a document in a folder of its own under its record's",
		changes: { [`${flowkit}/evidence/more/ev_race.json`]: "{}" },
		expected: [[`${flowkit}/evidence/more/ev_race.json`, "matches no record of the contract"]],
	},
	{
		name: "a document its schema refuses",
		changes: { [race]: withFields({ kind: "opinion" }) },
		expected: [[race, "isn't a valid evidence: /kind must be equal to one of the allowed values"]],
	},
	{
		name: "a document that isn't JSON",
		changes: { [race]: "{" },
		expected: [[race, "isn't a valid evidence: the document must be object"]],
	},
	{
		name: "a manifest of another major version",
		changes: { [flowkitManifest]: withFields({ schemaVersion: "1.0.0" }) },
		expected: [[flowkitManifest, "This snapshot uses contract version 1.0.0"]],
	},
	{
		name: "a file of a kind no fixture has",
		changes: { [`${flowkit}/notes.txt`]: "A note.\n", [`${flowkit}/README.md`]: "# Flowkit\n" },
		expected: [
			[`${flowkit}/README.md`, "is a kind of file no fixture has"],
			[`${flowkit}/notes.txt`, "is a kind of file no fixture has"],
		],
	},
	{
		name: "a file in no fixture",
		changes: { "fixtures/scale/evidence/ev_1.json": "{}" },
		expected: [["fixtures/scale/evidence/ev_1.json", "is in no fixture"]],
	},
	{
		name: "a file in no case of a language",
		changes: {
			"fixtures/languages/notes.txt": "A note.\n",
			"fixtures/languages/made-up/expected.json": "{}",
			"fixtures/languages/made-up/case/source/a.txt": "In neither side.\n",
			"fixtures/languages/made-up/case/source/head/a.txt": "In its place.\n",
		},
		expected: [
			["fixtures/languages/made-up/case/source/a.txt", "is in no case"],
			["fixtures/languages/made-up/expected.json", "is in no case"],
			["fixtures/languages/notes.txt", "is in no case"],
		],
	},
	{
		name: "an e-mail address in a case of a language",
		changes: { "fixtures/languages/made-up/case/source/head/a.txt": "someone@example.com\n" },
		expected: [["fixtures/languages/made-up/case/source/head/a.txt", "holds an e-mail address"]],
	},
	{
		name: "a fixture with no expected projection",
		changes: { [flowkitExpected]: null },
		expected: [[flowkitManifest, "has no expected.json beside it"]],
	},
	{
		name: "an anchor on a blob its file doesn't have",
		changes: raceAnchor({ blob: otherBlob }),
		expected: [[race, `on blob ${otherBlob}, and the file's new blob is`]],
	},
	{
		name: "a file anchor on a blob its file doesn't have",
		changes: raceAnchor({ blob: otherBlob, target: { kind: "file" } }),
		expected: [[race, "which the file has on neither side"], stale],
	},
	{
		name: "a context digest that isn't its blob's",
		changes: raceAnchor({}, { contextDigest: otherDigest }),
		expected: [[race, "whose context digest isn't the one its blob gives"]],
	},
	{
		name: "an anchor moved to another line with its old context digest",
		changes: raceAnchor({}, { startLine: 57, endLine: 57 }),
		expected: [
			[race, "file_database:57-57 whose context digest isn't the one its blob gives"],
			stale,
		],
	},
	{
		name: "an anchor that ends before it starts",
		changes: raceAnchor({}, { endLine: 57 }),
		expected: [[race, "file_database:58-57, which ends before it starts"], stale],
	},
	{
		name: "an anchor past its file's last line",
		changes: raceAnchor({}, { startLine: pastTheEnd, endLine: pastTheEnd }),
		expected: [[race, "the fixture has no source text for those lines"], stale],
	},
	{
		name: "an anchor on the old side of a file whose old text the fixture doesn't hold",
		changes: {
			[estimate]: edited<Evidence>(({ anchors }) => {
				Object.assign(anchors[0] ?? {}, { fileId: "file_geometry", blob: oldGeometryBlob });
				Object.assign(anchors[0]?.target ?? {}, { side: "old" });
			}),
		},
		expected: [
			[estimate, "the fixture has no source text for those lines"],
			[`${anchorsCase}/expected.json`, "isn't what the fixture's documents give"],
		],
	},
	{
		name: "a patch digest that isn't its change's",
		changes: {
			[flowkitManifest]: edited<SnapshotManifest>(({ files }) => {
				Object.assign(files[0] ?? {}, { patchDigest: otherDigest });
			}),
		},
		expected: [[flowkitManifest, "gives file_executor a patch digest that isn't"]],
	},
	{
		name: "line totals that aren't the text's, that are missing, or that no text gives",
		changes: {
			[flowkitManifest]: edited<SnapshotManifest>(({ files }) => {
				Object.assign(files[0]?.changedLines ?? {}, { added: 1 });
				delete files[1]?.changedLines;
			}),
			[patternsManifest]: edited<SnapshotManifest>(({ files }) => {
				Object.assign(files.at(-1) ?? {}, { changedLines: { added: 0, removed: 0 } });
			}),
		},
		expected: [
			[flowkitManifest, "gives file_executor line totals that aren't"],
			[flowkitManifest, "gives file_scheduler line totals that aren't"],
			[patternsManifest, "gives file_module_024 line totals that aren't"],
		],
	},
	{
		name: "an anchor on another comparison",
		changes: raceAnchor({ comparisonId: "cmp_other" }),
		expected: [[race, "has an anchor on comparison cmp_other, and the fixture's is cmp_482"]],
	},
	{
		name: "an anchor on a file the manifest doesn't have",
		changes: raceAnchor({ fileId: "file_nowhere" }),
		expected: [[race, "has an anchor on file_nowhere, which is no file of the manifest"], stale],
	},
	{
		name: "an edge's anchor on a blob its file doesn't have",
		changes: {
			[flowkitManifest]: edited<SnapshotManifest>(({ edges }) => {
				for (const anchor of edges.flatMap((edge) => edge.anchors)) {
					anchor.blob = otherBlob;
				}
			}),
		},
		expected: [[flowkitManifest, `file_scheduler:3-3 on blob ${otherBlob}`]],
	},
	{
		name: "a behavior change's anchor on a blob its file doesn't have",
		changes: {
			[capacity]: edited<BehaviorChange>(({ anchors }) => {
				Object.assign(anchors[0] ?? {}, { blob: otherBlob });
			}),
		},
		expected: [[capacity, `file_route_planner:76-76 on blob ${otherBlob}`]],
	},
	{
		name: "evidence on a revision that isn't the head",
		changes: { [race]: withFields({ revision: otherBlob }) },
		expected: [[race, `is on revision ${otherBlob}, and the comparison's head is`]],
	},
	{
		name: "evidence the manifest doesn't list",
		changes: {
			[`${flowkit}/evidence/ev_extra.json`]: edited<Evidence>((evidence) => {
				evidence.id = "ev_extra";
			})(readFileSync(join(root, race), "utf8")),
		},
		expected: [
			[`${flowkit}/evidence/ev_extra.json`, "is evidence the manifest doesn't list"],
			stale,
		],
	},
	{
		name: "evidence the manifest lists and no document gives",
		changes: { [race]: null },
		expected: [
			[flowkitManifest, "lists the evidence ev_race, and no document gives it"],
			[`${flowkit}/behavior-change/bc_scheduler_start.json`, "cites the evidence ev_race"],
			[`${flowkit}/behavior-change/bc_storage_booking.json`, "cites the evidence ev_race"],
			stale,
		],
	},
	{
		name: "a source file that isn't its blob",
		changes: { [executor]: (text) => `${text}\n` },
		expected: [
			[executor, "isn't its file's blob"],
			[
				`${flowkit}/snapshot-manifest/cmp_482_6.json`,
				"gives file_executor line totals that aren't",
			],
			[flowkitManifest, "gives file_executor line totals that aren't"],
			...[
				"evidence/ev_cancel_check",
				"behavior-change/bc_execution_recovery",
				"behavior-change/bc_executor_failure",
			].map((document): [file: string, detail: string] => [
				`${flowkit}/${document}.json`,
				"the fixture has no source text for those lines",
			]),
		],
	},
	{
		name: "a source file of no file in the manifest",
		changes: { [`${flowkit}/source/head/src/nowhere.ts`]: "export {};\n" },
		expected: [
			[`${flowkit}/source/head/src/nowhere.ts`, "is the text of no file the manifest has"],
		],
	},
	{
		name: "a source file that isn't its old blob",
		changes: { [basePage]: (text) => `${text}\n` },
		expected: [
			[basePage, "isn't its file's blob"],
			[patternsManifest, "gives file_page_001 line totals that aren't"],
		],
	},
	{
		name: "a source file of no file in the manifest at the base",
		changes: {
			[`${patternsCase}/source/base/docs/guides/guide-001.md`]: "# Guide 001\n",
			[`${anchorsCase}/source/base/services/dispatch/src/vehicle-limits.ts`]: "export {};\n",
		},
		expected: [
			[
				`${anchorsCase}/source/base/services/dispatch/src/vehicle-limits.ts`,
				"is the text of no file the manifest has at the base",
			],
			[
				`${patternsCase}/source/base/docs/guides/guide-001.md`,
				"is the text of no file the manifest has at the base",
			],
		],
	},
	{
		name: "an owner that is no subsystem",
		changes: {
			[flowkitManifest]: edited<SnapshotManifest>(({ files }) => {
				Object.assign(files[0] ?? {}, { ownerIds: ["sub_nowhere"] });
			}),
		},
		expected: [
			[flowkitManifest, "gives file_executor the owner sub_nowhere, which is no subsystem"],
			stale,
		],
	},
	{
		name: "a subsystem in no system",
		changes: {
			[flowkitManifest]: edited<SnapshotManifest>(({ subsystems }) => {
				Object.assign(subsystems[1] ?? {}, { systemId: "sys_nowhere" });
			}),
		},
		expected: [[flowkitManifest, "puts sub_expressions in sys_nowhere, which is no system"]],
	},
	{
		name: "an edge to a file the manifest doesn't have",
		changes: {
			[flowkitManifest]: edited<SnapshotManifest>(({ edges }) => {
				Object.assign(edges[0] ?? {}, { target: { kind: "file", fileId: "file_nowhere" } });
			}),
		},
		expected: [
			[flowkitManifest, "has the edge edge_executor_scheduler on file_nowhere, which is no file"],
			stale,
		],
	},
	{
		name: "an edge from a file the manifest doesn't have",
		changes: {
			[flowkitManifest]: edited<SnapshotManifest>(({ edges }) => {
				Object.assign(edges[0] ?? {}, { sourceFileId: "file_nowhere" });
			}),
		},
		expected: [
			[flowkitManifest, "has the edge edge_executor_scheduler on file_nowhere, which is no file"],
			stale,
		],
	},
	{
		name: "a file ID and a path used twice",
		changes: {
			[patternsManifest]: edited<SnapshotManifest>(({ unchangedFiles }) => {
				unchangedFiles.push({
					fileId: lastModule?.fileId ?? "",
					path: lastModule?.newPath ?? "",
					blob: otherBlob,
					ownerIds: lastModule?.ownerIds ?? [],
				});
			}),
		},
		expected: [
			[patternsManifest, "has the file ID file_module_024 more than once"],
			[patternsManifest, "has the path packages/cli/src/module-024.ts more than once"],
			staleBatch,
		],
	},
	{
		name: "a behavior change about a subsystem the manifest doesn't have",
		changes: { [polling]: withFields({ entity: { kind: "subsystem", id: "sub_nowhere" } }) },
		expected: [[polling, "is about sub_nowhere, which is no subsystem"]],
	},
	{
		name: "a behavior change that cites evidence no document gives",
		changes: { [polling]: withFields({ evidenceIds: ["ev_nowhere"] }) },
		expected: [[polling, "cites the evidence ev_nowhere, and no document gives it"]],
	},
	{
		name: "a pattern candidate that is no changed file",
		changes: {
			[guideLinks]: edited<Pattern>(({ candidates }) => void candidates.push("file_nowhere")),
		},
		expected: [
			[guideLinks, "has a candidate that is no changed file of the manifest"],
			[guideLinks, "has candidates that aren't its matches and its exceptions, each once"],
		],
	},
	{
		name: "a pattern candidate listed twice",
		changes: {
			[guideLinks]: edited<Pattern>(({ candidates }) => void candidates.push(candidates[0] ?? "")),
		},
		expected: [
			[guideLinks, "has a manifest digest that isn't the one its candidates give"],
			[guideLinks, "has candidates that aren't its matches and its exceptions, each once"],
		],
	},
	{
		name: "a manifest digest its candidates don't give",
		changes: { [guideLinks]: withFields({ manifestDigest: otherDigest }) },
		expected: [[guideLinks, "has a manifest digest that isn't the one its candidates give"]],
	},
	{
		name: "a pattern ID that isn't its comparison and its rule",
		changes: { [guideLinks]: withFields({ id: "pat_1" }) },
		expected: [
			[guideLinks, "has a manifest digest that isn't the one its candidates give"],
			[guideLinks, "has the ID pat_1, which isn't its comparison, its rule and its edit"],
			staleBatch,
		],
	},
	{
		name: "a pattern on another comparison",
		changes: { [guideLinks]: withFields({ comparisonId: "cmp_other" }) },
		expected: [
			[guideLinks, "is on comparison cmp_other, and the fixture's is cmp_patterns"],
			[guideLinks, "has a manifest digest that isn't the one its candidates give"],
			[guideLinks, "which isn't its comparison, its rule and its edit"],
		],
	},
	{
		name: "a review mark on another comparison",
		changes: { [mark]: withFields({ comparisonId: "cmp_other" }) },
		expected: [[mark, "is on comparison cmp_other, and the fixture's is cmp_patterns"]],
	},
	{
		name: "a review mark on a file the manifest doesn't have",
		changes: { [mark]: withFields({ fileId: "file_nowhere" }) },
		expected: [[mark, "marks file_nowhere, which is no changed file of the manifest"], staleBatch],
	},
	{
		name: "a review mark whose patch digest isn't its file's",
		changes: { [mark]: withFields({ patchDigest: otherDigest }) },
		expected: [[mark, "has a patch digest that isn't its file's"]],
	},
	{
		name: "an expected projection the documents don't give",
		changes: {
			[flowkitExpected]: edited<Expected>(({ counts }) => {
				counts.files = 19;
			}),
		},
		expected: [stale],
	},
	{
		name: "a review path that stops at an unknown file",
		changes: {
			[retryPath]: edited<ReviewPath>(({ stops }) => {
				Object.assign(stops[0] ?? {}, { fileId: "file_x" });
				Object.assign(stops[0]?.anchor ?? {}, { fileId: "file_x" });
			}),
		},
		expected: [[retryPath, "has an anchor on file_x, which is no file of the manifest"]],
	},
	{
		name: "a review path whose stop is anchored in another file, or on another comparison",
		changes: {
			[retryPath]: edited<ReviewPath>(({ stops }) => {
				Object.assign(stops[0] ?? {}, { fileId: "file_x" });
				Object.assign(stops[1]?.anchor ?? {}, { comparisonId: "cmp_x" });
			}),
		},
		expected: [
			[retryPath, "has an anchor on comparison cmp_x"],
			[retryPath, "stops at file_x with an anchor on file_workflows"],
		],
	},
	{
		name: "a review path that follows an unknown edge",
		changes: { [retryPath]: withFields({ edgeIds: ["edge_x"] }) },
		expected: [[retryPath, "follows edge_x, which is no edge of the manifest"]],
	},
	{
		name: "a commit's text that isn't what the commit leaves",
		changes: { [commitExecutor]: (text) => `${text}\n` },
		expected: [
			[commitExecutor, "isn't the text cmp_482_3 leaves src/execution/executor.ts at"],
			[thirdCommit, "gives file_executor line totals that aren't"],
			[`${flowkit}/snapshot-manifest/cmp_482_6.json`, "gives file_executor line totals"],
		],
	},
	{
		name: "a commit that no manifest gives, and one that starts nowhere",
		changes: { [`${flowkit}/snapshot-manifest/cmp_482_1.json`]: null },
		expected: [
			[`${flowkit}/commit/cmp_482_1.json`, "is on comparison cmp_482_1, and no manifest gives it"],
			[flowkitManifest, "cmp_482_2 starts at"],
			[flowkitManifest, "cmp_482_3 uses file_database at another blob"],
			[flowkitManifest, "cmp_482_5 uses file_database at another blob"],
			[flowkitManifest, "the commits leave file_database at another blob"],
			[flowkitManifest, "the commits leave file_migration at another blob"],
		],
	},
	{
		name: "a manifest of no commit",
		changes: { [`${flowkit}/commit/cmp_482_7.json`]: null },
		expected: [
			[`${flowkit}/snapshot-manifest/cmp_482_7.json`, "is the manifest of no commit"],
			[flowkitManifest, "the last commit ends at"],
			[flowkitManifest, "the commits leave file_notify at another blob"],
		],
	},
	{
		name: "a check of another revision that supports evidence no document gives",
		changes: { [cancelCheck]: withFields({ revision: otherBlob, evidenceIds: ["ev_nowhere"] }) },
		expected: [
			[cancelCheck, `tested ${otherBlob}, which is no revision of the review`],
			[cancelCheck, "supports the evidence ev_nowhere, and no document gives it"],
		],
	},
	{
		name: "a pull request on a host that isn't example.com",
		changes: {
			[`${flowkit}/pull-request.json`]: withFields({ url: "https://example.com.invalid/pull/1" }),
		},
		expected: [[`${flowkit}/pull-request.json`, "names https://example.com.invalid/pull/1"]],
	},
	{
		name: "a credential",
		changes: { "fixtures/README.md": (text) => `${text}\n${plantedToken}\n` },
		expected: [["fixtures/README.md", "holds a credential"]],
	},
	{
		name: "a URL outside the README",
		changes: {
			[race]: withFields({ summary: "See https://example.invalid/claims for the report." }),
		},
		expected: [[race, "names https://example.invalid/claims"]],
	},
	{
		name: "a public pull request's URL outside the README",
		changes: {
			[race]: withFields({
				summary: "See https://github.com/uxfront-com/unframework/pull/415 for it.",
			}),
		},
		expected: [[race, "names https://github.com/uxfront-com/unframework/pull/415"]],
	},
	{
		name: "a URL in the README that is neither public pull request",
		changes: { "fixtures/README.md": (text) => `${text}\nSee https://example.invalid/claims.\n` },
		expected: [["fixtures/README.md", "names https://example.invalid/claims"]],
	},
	{
		name: "an e-mail address",
		changes: { "fixtures/README.md": (text) => `${text}\nWrite to reviewer@example.invalid.\n` },
		expected: [["fixtures/README.md", "holds an e-mail address"]],
	},
];

// `%s` prints a name whole, where `$name` cuts it at 40 characters.
test.each(plantedProblems.map(({ name, changes, expected }) => [name, changes, expected] as const))(
	"a fixture problem is found: %s",
	async (_, changes, expected) => {
		expect(await problemsWith(changes)).toEqual(
			expected.map(([file, detail]) => ({ file, detail: expect.stringContaining(detail) })),
		);
	},
);

test("a pattern's manifest digest is the same whatever order its candidates are in", async () => {
	const reversed = edited<Pattern>(({ candidates }) => void candidates.reverse());
	expect(await problemsWith({ [guideLinks]: reversed })).toEqual([]);
});

test("a file anchor may be on its file's old blob", async () => {
	// Only expected.json is stale, since the finding no longer has a line.
	expect(
		await problemsWith(raceAnchor({ blob: oldDatabaseBlob, target: { kind: "file" } })),
	).toEqual([{ file: stale[0], detail: expect.stringContaining(stale[1]) }]);
});

test("an anchor may point into a file the comparison leaves as it is", async () => {
	const text = "export const maxLoad = 900;\nexport const maxStops = 40;\n";
	const blob = gitBlobId(Buffer.from(text));
	const [file] = manifestOf(anchorsCase).unchangedFiles;
	const digest = await contextDigest(splitLines(text), 1, 1);
	const found = await problemsWith({
		[`${anchorsCase}/source/head/${file?.path}`]: text,
		[`${anchorsCase}/snapshot-manifest.json`]: edited<SnapshotManifest>(({ unchangedFiles }) => {
			Object.assign(unchangedFiles[0] ?? {}, { blob });
		}),
		[`${anchorsCase}/evidence/ev_stale_estimate.json`]: edited<Evidence>(({ anchors }) => {
			Object.assign(anchors[0] ?? {}, { fileId: file?.fileId, blob });
			Object.assign(anchors[0]?.target ?? {}, { startLine: 1, endLine: 1, contextDigest: digest });
		}),
	});
	// Only expected.json is stale, since the finding is on another line.
	expect(found).toEqual([
		{ file: `${anchorsCase}/expected.json`, detail: expect.stringContaining(stale[1]) },
	]);
});
