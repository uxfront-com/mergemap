import { createHash } from "node:crypto";

import { readSnapshotManifest, validate } from "@mergemap/contracts";
import type {
	BehaviorChange,
	ReviewAction,
	ReviewEvent,
	SnapshotManifest,
} from "@mergemap/contracts";
import { behaviorDigest, patchDigest } from "@mergemap/review";
import { expect, test } from "vitest";

import type { DataPolicy } from "./policy";
import { evidenceIdsOf, fileIdsOf, isPinned, projectEvent, projectSnapshot } from "./project";
import { fixedSentences, isOwnReason } from "./reasons";
import { pinPullRequest } from "./service";
import { temporaryStore } from "./store-support";
import {
	act,
	behaviorOn,
	commentOn,
	connectTo,
	decide,
	exampleManifest,
	examplePull,
	exampleTexts,
	localFileId,
	markOn,
	pull,
	standIn,
	syncTo,
} from "./test-support";
import type { ExampleTexts } from "./test-support";

/** Every field of a document, like `files[].oldPath`, once and sorted. */
function fieldsIn(value: unknown, path = ""): Array<string> {
	if (typeof value !== "object" || value === null) {
		return [path];
	}
	const inside = Array.isArray(value)
		? value.flatMap((item) => fieldsIn(item, `${path}[]`))
		: Object.entries(value).flatMap(([key, item]) =>
				fieldsIn(item, path === "" ? key : `${path}.${key}`),
			);
	return [...new Set(inside)].sort();
}

/** The values of a field, in order. */
function valuesOf(value: unknown, field: string, path = ""): Array<unknown> {
	if (typeof value !== "object" || value === null) {
		return path === field ? [value] : [];
	}
	return Array.isArray(value)
		? value.flatMap((item) => valuesOf(item, field, `${path}[]`))
		: Object.entries(value).flatMap(([key, item]) =>
				valuesOf(item, field, path === "" ? key : `${path}.${key}`),
			);
}

/** The document with a field nobody knows in each of its objects. */
function withUnknownFields<T>(value: T): T {
	return JSON.parse(
		JSON.stringify(value, (_key, item: unknown) =>
			typeof item === "object" && item !== null && !Array.isArray(item)
				? { ...item, unheardOf: "MARKER" }
				: item,
		),
	);
}

const project = async (
	manifest: SnapshotManifest,
	policy: DataPolicy,
	behaviorChanges: Array<BehaviorChange> = [],
) => {
	const pinned = await pinPullRequest(connectTo(await standIn()), pull);
	const projected = await projectSnapshot(
		{ manifest, behaviorChanges, evidence: [], patterns: [] },
		pinned.comparison,
		policy,
		fileIdsOf(manifest, pinned.comparison),
	);
	if ("failed" in projected) {
		throw new Error(projected.failed);
	}
	return projected;
};

const eventOf = (manifest: SnapshotManifest, action: ReviewAction): ReviewEvent => ({
	sequence: 7,
	operationId: "op_7",
	snapshotId: manifest.snapshotId,
	action,
	actorId: "local",
	reviewId: "rev_local",
	comparisonId: manifest.comparison.id,
	at: "2026-01-05T10:00:00Z",
});

const actionsOn = (manifest: SnapshotManifest): Array<ReviewAction> => [
	markOn(manifest),
	{ kind: "unmark-file", fileId: manifest.files[0]?.fileId ?? "" },
	commentOn(manifest, "Is this rounded twice?"),
	{ kind: "remove-comment", commentId: "comment_1" },
	{ kind: "restore-comment", commentId: "comment_1" },
	decide("Looks right."),
];

async function sentEvents(manifest: SnapshotManifest, events: Array<ReviewEvent>) {
	const fileIds = fileIdsOf(manifest, manifest.comparison);
	const scope = {
		local: { manifest, behaviorChanges: [], evidence: [], patterns: [] },
		sent: await project(manifest, "full-analysis"),
		fileIds,
		evidenceIds: evidenceIdsOf([], manifest.comparison, fileIds),
	};
	return Promise.all(events.map((event) => projectEvent(event, scope)));
}

const comparisonFields = [
	"comparison.base",
	"comparison.configurationVersion",
	"comparison.engineVersion",
	"comparison.head",
	"comparison.id",
	"comparison.method",
	"comparison.permissions.base",
	"comparison.permissions.head",
	"comparison.repositoryId",
	"comparison.schemaVersion",
	"comparison.targetTip",
];

/** What a snapshot sends under every policy. */
const always = [
	"analyzers[].id",
	"analyzers[].version",
	...comparisonFields,
	"coverage[].capabilities.framework.reason",
	"coverage[].capabilities.framework.status",
	"coverage[].capabilities.repository.status",
	"coverage[].capabilities.semantics.reason",
	"coverage[].capabilities.semantics.status",
	"coverage[].capabilities.syntax.status",
	"coverage[].capabilities.verification.status",
	"coverage[].scope.fileId",
	"coverage[].scope.kind",
	"coverage[].scope.path",
	"edges[].id",
	"edges[].kind",
	"edges[].oldStatus",
	"edges[].producer.id",
	"edges[].producer.version",
	"edges[].sourceFileId",
	"edges[].status",
	"edges[].target.fileId",
	"edges[].target.kind",
	"edges[].target.reference",
	"files[].changedLines.added",
	"files[].changedLines.removed",
	"files[].coverage",
	"files[].fileId",
	"files[].newBlob",
	"files[].newMode",
	"files[].newPath",
	"files[].oldBlob",
	"files[].oldMode",
	"files[].oldPath",
	"files[].ownerIds[]",
	"files[].patch",
	"files[].patchDigest",
	"files[].status",
	"ownership.base.problem",
	"ownership.base.source",
	"ownership.head.source",
	"patternSearch",
	"schemaVersion",
	"snapshotId",
	"subsystems[].id",
	"subsystems[].name",
	"subsystems[].systemId",
	"systems[].id",
	"systems[].name",
	"unchangedFiles[].blob",
	"unchangedFiles[].fileId",
	"unchangedFiles[].ownerIds[]",
	"unchangedFiles[].path",
];

/** What the wider policies add: where each edge is in its file. */
const places = [
	"edges[].anchors[].blob",
	"edges[].anchors[].comparisonId",
	"edges[].anchors[].fileId",
	"edges[].anchors[].state",
	"edges[].anchors[].target.contextDigest",
	"edges[].anchors[].target.endLine",
	"edges[].anchors[].target.kind",
	"edges[].anchors[].target.side",
	"edges[].anchors[].target.startLine",
];

/** What is sent with another value than the local one, under every policy. */
const alwaysReplaced = [
	"comparison.method",
	"comparison.permissions.head",
	"comparison.targetTip",
	"coverage[].capabilities.framework.reason",
	"coverage[].capabilities.semantics.reason",
	"coverage[].scope.fileId",
	"edges[].id",
	"edges[].sourceFileId",
	"edges[].target.fileId",
	"files[].fileId",
	"ownership.base.problem",
	"snapshotId",
	"unchangedFiles[].fileId",
];

/** The texts that `metadata-only` replaces too. */
const names = [
	"coverage[].scope.path",
	"edges[].target.reference",
	"files[].newPath",
	"files[].oldPath",
	"files[].ownerIds[]",
	"files[].patchDigest",
	"subsystems[].id",
	"subsystems[].name",
	"subsystems[].systemId",
	"systems[].id",
	"systems[].name",
	"unchangedFiles[].ownerIds[]",
	"unchangedFiles[].path",
];

const eventFields = [
	["action.contextDigest", "action.fileId", "action.kind"],
	["action.fileId", "action.kind"],
	[
		"action.anchor.blob",
		"action.anchor.comparisonId",
		"action.anchor.fileId",
		"action.anchor.state",
		"action.anchor.target.contextDigest",
		"action.anchor.target.endLine",
		"action.anchor.target.kind",
		"action.anchor.target.side",
		"action.anchor.target.startLine",
		"action.body",
		"action.commentId",
		"action.kind",
	],
	["action.commentId", "action.kind"],
	["action.commentId", "action.kind"],
	["action.body", "action.decision", "action.kind"],
].map((fields) => [...fields, "operationId", "snapshotId"]);

test.each<[DataPolicy, Array<string>, Array<string>]>([
	["metadata-only", always, [...alwaysReplaced, ...names]],
	["structured-evidence", [...always, ...places], [...alwaysReplaced, "edges[].anchors[].fileId"]],
	["selective-source", [...always, ...places], [...alwaysReplaced, "edges[].anchors[].fileId"]],
	["full-analysis", [...always, ...places], [...alwaysReplaced, "edges[].anchors[].fileId"]],
])("C1 %s sends these fields and no other", async (policy, sent, replaced) => {
	const store = await temporaryStore();
	const hosted = await standIn({ policy });
	const local = await exampleManifest();
	await act(store, local, ...actionsOn(local));
	await syncTo(hosted, store, local);

	const [completion] = hosted.to(/\/complete$/);
	const { lease: _lease, manifest, ...rest } = JSON.parse(completion?.body ?? "");
	expect(rest).toEqual({});
	expect(fieldsIn(manifest)).toEqual([...sent].sort());
	expect(
		fieldsIn(manifest).filter(
			(field) =>
				JSON.stringify(valuesOf(manifest, field)) !== JSON.stringify(valuesOf(local, field)),
		),
	).toEqual([...replaced].sort());
	expect(readSnapshotManifest(manifest)).toEqual(manifest);

	const requests = hosted.to(/\/events$/).map(({ body }) => JSON.parse(body));
	expect(requests.map((request) => fieldsIn(request))).toEqual(eventFields);
	for (const request of requests) {
		expect(validate("review-event-request", request).ok).toBe(true);
	}
	const [start] = hosted.to(/\/runs$/);
	expect(fieldsIn(JSON.parse(start?.body ?? ""))).toEqual([
		"model",
		"operationId",
		"profile",
		"runner",
	]);
});

test("C1 a field that isn't on the list isn't sent, at any level", async () => {
	const local = await exampleManifest();
	const events = actionsOn(local).map((action) => eventOf(local, action));
	const widened = withUnknownFields(local);
	const widenedEvents = withUnknownFields(events);
	expect(JSON.stringify([widened, widenedEvents]).split("MARKER").length).toBeGreaterThan(60);

	for (const policy of ["metadata-only", "full-analysis"] as const) {
		expect(await project(widened, policy)).toEqual(await project(local, policy));
	}
	expect(await sentEvents(widened, widenedEvents)).toEqual(await sentEvents(local, events));
	expect(JSON.stringify(await sentEvents(widened, widenedEvents))).not.toContain("MARKER");
	expect(JSON.stringify(await project(widened, "full-analysis"))).not.toContain("MARKER");
});

/** A text as it is inside a JSON body. */
const inJson = (text: string): string => JSON.stringify(text).slice(1, -1);

/** The bodies a stand-in gets when a review with these texts is synced. */
async function sentWith(texts: Partial<ExampleTexts>, policy: DataPolicy) {
	const store = await temporaryStore();
	const hosted = await standIn({ policy });
	const manifest = await exampleManifest(texts);
	await act(store, manifest, ...actionsOn(manifest));
	const { items } = await syncTo(hosted, store, manifest);
	expect(items.map(({ state }) => state)).toEqual(Array(7).fill("synced"));
	return { bodies: hosted.bodies(), manifest, sent: hosted.manifests()[0] };
}

test("C3 no path, symbol, name or prose leaves under metadata-only", async () => {
	const texts: ExampleTexts = {
		path: "hidden/PathMarker.ts",
		oldPath: "hidden/OldPathMarker.ts",
		addedPath: "hidden/AddedPathMarker.ts",
		removedPath: "hidden/RemovedPathMarker.ts",
		unchangedPath: "hidden/SamePathMarker.ts",
		rootPath: "hidden/RootPathMarker",
		reference: "SymbolMarker.charge",
		systemId: "SystemIdMarker",
		systemName: "System Name Marker",
		subsystemId: "SubsystemIdMarker",
		subsystemName: "Subsystem Name Marker",
		reason: "The prose marker says that an import points nowhere.",
		problem: "The other prose marker says that the file is broken.",
	};
	const { bodies, manifest } = await sentWith(texts, "metadata-only");

	expect(JSON.stringify(manifest)).toContain("SymbolMarker");
	expect(bodies).toContain("withheld/file-1");
	expect(bodies).not.toMatch(/marker|hidden/i);
	// Nor what confirms a guess of a path.
	for (const file of manifest.files) {
		expect(bodies).not.toContain(await patchDigest(file));
		for (const path of [file.oldPath, file.newPath].filter((it) => it !== null)) {
			expect(bodies).not.toContain(localFileId(path));
			expect(bodies).not.toContain(createHash("sha256").update(path).digest("hex").slice(0, 32));
		}
	}
	expect(bodies).not.toContain(localFileId(texts.unchangedPath));
});

const sourceLines = [
	'import billing from "./billing"',
	"from billing import charge",
	"if total > limit:",
	"const total = 1",
	"return total",
	"export default total",
	"charge(total);",
	"<Billing :total />",
	"fn charge(total: u32) {",
	"    total += 1",
	"else:",
	"i++",
	"# total is late",
	"@Injectable()",
	"use std::fs;",
	"total.value ??= limit",
];

test.each(sourceLines)(
	"C3 the source line %j never leaves under structured-evidence",
	async (line) => {
		const { bodies, sent } = await sentWith(
			{
				reference: line,
				systemId: line,
				systemName: line,
				subsystemId: line,
				subsystemName: line,
				reason: line,
				problem: line,
			},
			"structured-evidence",
		);

		expect(bodies).not.toContain(inJson(line));
		expect(sent?.files[0]?.newPath).toBe(exampleTexts.path);
	},
);

const references = [
	"./billing",
	"@scope/pkg/sub",
	"node:fs",
	"vue",
	"store.charge",
	"$fetch",
	"~/utils",
	"#imports",
	"./a.svg?raw",
	"std::fs",
	"naïve.té",
];
const realNames = [
	"Core Engine",
	"Billing & Payments",
	"Data Layer (EU)",
	"inferred-subsystem:src/billing",
	"inferred-system:",
	"Repository root",
	"packages/ui",
	"C++ core",
	"Ops, on-call",
	"sub_execution",
	"apps/[locale]",
];

test("C3 the real references and names arrive under structured-evidence", async () => {
	expect(references).toHaveLength(realNames.length);
	for (const [index, name] of realNames.entries()) {
		const reference = references[index] ?? "";
		const local = await exampleManifest({ reference, systemName: name, subsystemId: name });
		const { manifest, withheld } = await project(local, "structured-evidence");

		expect(manifest.edges[1]?.target).toEqual({ kind: "unresolved", reference });
		expect(manifest.systems[0]?.name).toBe(name);
		expect(manifest.subsystems[0]?.id).toBe(name);
		expect(new Set(withheld.map(({ field }) => field))).toEqual(
			new Set(["ownership.problem", "coverage.semantics.reason", "coverage.framework.reason"]),
		);
	}
});

test("a file has one ID under every policy, and identical files have two", async () => {
	const local = await exampleManifest();
	const strict = await project(local, "metadata-only");
	const wide = await project(local, "full-analysis");
	const idsOf = ({ manifest }: typeof wide) =>
		[...manifest.files, ...manifest.unchangedFiles].map(({ fileId }) => fileId);

	expect(idsOf(strict)).toEqual(idsOf(wide));
	expect(new Set(idsOf(wide)).size).toBe(6);
	expect(strict.manifest.snapshotId).toBe(wide.manifest.snapshotId);
	expect(strict.manifest.comparison.head).toBe(examplePull.head);
});

test("the same change in another comparison has another ID", async () => {
	const local = await exampleManifest();
	const elsewhere = await exampleManifest({}, { ...examplePull, head: "e".repeat(40) });
	const here = new Set(fileIdsOf(local, local.comparison).local.keys());
	expect(here.size).toBe(6);
	expect(
		[...fileIdsOf(elsewhere, elsewhere.comparison).local.keys()].filter((id) => here.has(id)),
	).toEqual([]);
});

test("a comment keeps the state of its anchor", async () => {
	const local = await exampleManifest();
	const comment = commentOn(local, "Fine.");
	if (comment.kind !== "add-comment") {
		throw new Error("The example isn't a comment.");
	}
	const outdated = { ...comment, anchor: { ...comment.anchor, state: "outdated" as const } };
	expect(await sentEvents(local, [eventOf(local, outdated)])).toMatchObject([
		{ request: { action: { anchor: { state: "outdated" } } } },
	]);
});

test("a stand-in shows a rename, and never one to the same path", async () => {
	const { manifest } = await project(await exampleManifest(), "metadata-only");

	expect(manifest.files.map(({ oldPath, newPath }) => [oldPath, newPath])).toEqual([
		["withheld/file-1", "withheld/file-1"],
		["withheld/file-2-old", "withheld/file-2"],
		[null, "withheld/file-3"],
		[null, "withheld/file-4"],
		["withheld/file-5", null],
	]);
	expect(manifest.unchangedFiles[0]?.path).toBe("withheld/file-6");
	expect(manifest.files[0]?.patchDigest).toBe(await patchDigest(manifest.files[0]!));
});

test.each([
	["an owner nobody defines", { subsystems: [] }],
	["an edge on a file it doesn't list", { unchangedFiles: [] }],
	["a finding that has no record", { evidenceIds: ["ev_1"] }],
])("a manifest with %s isn't sent", async (_, fields) => {
	const local = { ...(await exampleManifest()), ...fields };
	const store = await temporaryStore();
	const hosted = await standIn();

	const { items } = await syncTo(hosted, store, local);

	expect(items).toEqual([
		{ kind: "snapshot", id: "snap_local", state: "failed", reason: "unusable-snapshot" },
	]);
	expect(hosted.to(/runs/)).toEqual([]);
});

test.each(["", "0.1.0 beta", "secret\nline", "a".repeat(201)])(
	"a snapshot with the version %j isn't sent",
	async (version) => {
		const local = await exampleManifest();
		const pinned = await pinPullRequest(connectTo(await standIn()), pull);
		const analyzers = [{ id: "typescript", version }];
		expect(
			await projectSnapshot(
				{ manifest: { ...local, analyzers }, behaviorChanges: [], evidence: [], patterns: [] },
				pinned.comparison,
				"full-analysis",
				fileIdsOf(local, pinned.comparison),
			),
		).toEqual({ failed: "unusable-id" });
	},
);

/** A text that no pattern takes for a secret, so only the check on an ID can stop it. */
const TEXT_ID = "a line of text";

test.each<[string, (local: SnapshotManifest) => Partial<SnapshotManifest>]>([
	[
		"comparison.engineVersion",
		({ comparison }) => ({ comparison: { ...comparison, engineVersion: TEXT_ID } }),
	],
	[
		"comparison.configurationVersion",
		({ comparison }) => ({ comparison: { ...comparison, configurationVersion: TEXT_ID } }),
	],
	[
		"comparison.schemaVersion",
		({ comparison }) => ({ comparison: { ...comparison, schemaVersion: TEXT_ID } }),
	],
	["schemaVersion", () => ({ schemaVersion: TEXT_ID })],
	["analyzers[].id", () => ({ analyzers: [{ id: TEXT_ID, version: "0.1.0" }] })],
	[
		"edges[].producer.id",
		({ edges }) => ({
			edges: edges.map((edge) => ({ ...edge, producer: { id: TEXT_ID, version: "0.1.0" } })),
		}),
	],
])("a snapshot with a text in %s isn't sent", async (_, change) => {
	const example = await exampleManifest();
	const local = { ...example, ...change(example) };
	const pinned = await pinPullRequest(connectTo(await standIn()), pull);
	expect(
		await projectSnapshot(
			{ manifest: local, behaviorChanges: [], evidence: [], patterns: [] },
			pinned.comparison,
			"full-analysis",
			fileIdsOf(local, pinned.comparison),
		),
	).toEqual({ failed: "unusable-id" });
});

test.each<[string, (local: SnapshotManifest) => ReviewEvent]>([
	["operationId", (local) => ({ ...eventOf(local, decide("Fine.")), operationId: TEXT_ID })],
	["the commentId it adds", (local) => eventOf(local, commentOn(local, "Fine.", TEXT_ID))],
	[
		"the commentId it removes",
		(local) => eventOf(local, { kind: "remove-comment", commentId: TEXT_ID }),
	],
	[
		"the commentId it restores",
		(local) => eventOf(local, { kind: "restore-comment", commentId: TEXT_ID }),
	],
])("an event with a text in %s isn't sent", async (_, eventIn) => {
	const local = await exampleManifest();
	expect(await sentEvents(local, [eventIn(local)])).toEqual([{ failed: "unusable-id" }]);
});

test("a comparison under another ID of its repository is sent under the pinned one's", async () => {
	const local = await exampleManifest({}, { ...examplePull, repositoryId: "repo_local" });
	const { comparison: pinned } = await exampleManifest();
	expect(local.comparison.id).not.toBe(pinned.id);
	expect(isPinned(local.comparison, pinned)).toBe(true);

	const { manifest } = await project(
		{ ...local, comparison: { ...local.comparison, id: TEXT_ID, repositoryId: TEXT_ID } },
		"full-analysis",
	);
	expect(manifest.comparison).toMatchObject({ id: pinned.id, repositoryId: "repo_1" });
	expect(manifest.edges[0]?.anchors[0]?.comparisonId).toBe(pinned.id);
	expect(JSON.stringify(manifest)).not.toContain(TEXT_ID);
});

test.each([
	["base", { base: "e".repeat(40) }],
	["head", { head: "e".repeat(40) }],
])("a comparison with another %s isn't the pinned one", async (_, fields) => {
	const { comparison } = await exampleManifest();
	expect(isPinned(comparison, { ...comparison, targetTip: "f".repeat(40) })).toBe(true);
	expect(isPinned({ ...comparison, ...fields }, comparison)).toBe(false);
});

test("a mark that is outdated here, and one that isn't, are the same on the service", async () => {
	const local = await exampleManifest();
	const mark = markOn(local);
	const none = await behaviorDigest([]);
	const [outdated, current] = await sentEvents(local, [
		eventOf(local, mark),
		eventOf(local, {
			kind: "mark-file",
			fileId: local.files[0]?.fileId ?? "",
			contextDigest: none,
		}),
	]);
	expect(outdated).toMatchObject({
		request: { action: { kind: "mark-file", contextDigest: `sha256:${"0".repeat(64)}` } },
	});
	expect(current).toMatchObject({
		request: { action: { kind: "mark-file", contextDigest: none } },
	});
});

test("a group that the open review doesn't list isn't sent, and an undo goes by its batch", async () => {
	const manifest = await exampleManifest();
	const actions: Array<ReviewAction> = [
		{
			kind: "mark-group",
			patternId: `${manifest.comparison.id}/replace-text/0123456789ab`,
			manifestDigest: `sha256:${"6".repeat(64)}`,
		},
		{ kind: "undo-group", batchId: "op_1" },
		{ kind: "undo-group", batchId: "a batch" },
	];
	expect(
		await sentEvents(
			manifest,
			actions.map((action) => eventOf(manifest, action)),
		),
	).toEqual([
		{ restricted: "group-not-in-snapshot" },
		{ request: expect.objectContaining({ action: actions[1] }) },
		{ failed: "unusable-id" },
	]);
});

test("a stand-in is never an ID that is really there", async () => {
	const local = await exampleManifest({
		systemId: "withheld-system-2",
		subsystemId: "withheld-subsystem-1",
	});
	const [system] = local.systems;
	const { manifest } = await project(
		{
			...local,
			// The second one's stand-in would be the first one's own ID.
			systems: [system!, { id: "password=hunter2", name: "Second" }],
		},
		"full-analysis",
		[behaviorOn(local, { entity: { kind: "system", id: "withheld-system-4" } })],
	);

	expect(manifest.systems.map(({ id }) => id)).toEqual(["withheld-system-2", "withheld-system-6"]);
	expect(manifest.subsystems[0]).toMatchObject({
		id: "withheld-subsystem-1",
		systemId: "withheld-system-2",
	});
});

test("a rename with a secret in its old path alone loses both paths, for that reason", async () => {
	const local = await exampleManifest();
	const renamed = local.files[1];
	if (renamed === undefined) {
		throw new Error("The example has no renamed file.");
	}
	renamed.oldPath = "src/password=hunter2.ts";
	const { manifest, withheld } = await project(local, "full-analysis");

	expect(manifest.files[1]).toMatchObject({
		oldPath: "withheld/file-2-old",
		newPath: "withheld/file-2",
	});
	expect(manifest.files[1]?.patchDigest).not.toBe(await patchDigest(renamed));
	expect(withheld.filter(({ reason }) => reason !== "policy")).toEqual([
		{ field: "file.oldPath", id: renamed.fileId, reason: "secret" },
		{ field: "file.newPath", id: renamed.fileId, reason: "secret" },
	]);
});

test("a manifest of 20,000 files and 40,000 edges is projected in a few seconds", async () => {
	const local = await exampleManifest();
	const [file] = local.files;
	const [, edge] = local.edges;
	if (file === undefined || edge === undefined) {
		throw new Error("The example has no file or no edge.");
	}
	const files = Array.from({ length: 20_000 }, (_, index) => ({
		...file,
		fileId: `file_${index}`,
	}));
	const edges = Array.from({ length: 40_000 }, () => ({ ...edge, sourceFileId: "file_1" }));
	const start = performance.now();
	const { manifest } = await project(
		{ ...local, files, edges, unchangedFiles: [], coverage: [] },
		"structured-evidence",
	);
	expect(performance.now() - start).toBeLessThan(5000);
	expect(new Set(manifest.files.map(({ fileId }) => fileId)).size).toBe(20_000);
});

const STAYS = "The reason stays on the reviewer's machine.";

/** The reason that arrives for a file's semantics, and how many reasons are listed as withheld. */
async function reasonSent(reason: string, policy: DataPolicy) {
	const { manifest, withheld } = await project(await exampleManifest({ reason }), policy);
	const [semantics] = manifest.coverage.map(({ capabilities }) => capabilities.semantics);
	return {
		reason: semantics?.status === "available" ? undefined : semantics?.reason,
		withheld: withheld.filter(({ field }) => field === "coverage.semantics.reason").length,
	};
}

const ownReasons = [
	...Object.values(fixedSentences).flat(),
	"1 unresolved reference.",
	"12 unresolved references.",
	"1 import is only known at run time.",
	"3 imports are only known at run time.",
	"1 file couldn't be read.",
	"2 files could only be read in part, so there may be more imports.",
	"2 unresolved references. 1 file couldn't be read, so there may be more imports.",
	"1 unresolved reference in Python files.",
	"12 unresolved references in Python files.",
	"1 import in Python files is only known at run time.",
	"3 imports in Python files are only known at run time.",
	"1 Python file couldn't be read.",
	"2 Python files could only be read in part, so there may be more imports.",
	"2 unresolved references. 2 unresolved references in Python files.",
	"1 HTTP call is only known at run time.",
	"2 HTTP calls are only known at run time.",
	"1 HTTP call has no handler that was read.",
	"2 HTTP calls have no handler that was read.",
	"1 HTTP call matches no route that was read.",
	"2 HTTP calls match no route that was read.",
	"1 HTTP call matches too many routes to list.",
	"2 HTTP calls match too many routes to list.",
	"1 HTTP route has no caller that was found.",
	"2 HTTP routes have no caller that was found.",
	"1 HTTP route may have callers that aren't listed.",
	"2 HTTP routes may have callers that aren't listed.",
	"1 HTTP route is only known at run time.",
	"2 HTTP routes are only known at run time.",
	"1 HTTP call is only known at run time. It uses an HTTP library that isn't read.",
	"Base: This file is binary. Head: This file is too large to read.",
	"Base: 1 unresolved reference. Part of this file couldn't be read, so it may import more.",
	"Head: This file is binary.",
];

test.each(ownReasons)("the reason %j of Mergemap's own is sent", async (reason) => {
	for (const policy of ["metadata-only", "structured-evidence"] as const) {
		expect(await reasonSent(reason, policy)).toEqual({ reason, withheld: 0 });
	}
});

test.each([
	"Two imports point nowhere.",
	...[
		"No adapter reads this file.",
		"This file is binary.",
		"This file is too large to read.",
		"This file's text isn't available.",
	].flatMap((sentence) => [
		`${sentence} const total = 1`,
		`src/refund.ts: ${sentence}`,
		`${sentence}\n`,
		`${sentence}${sentence}`,
	]),
	"this file is binary.",
	"Base: This file is binary. Head: return total",
	"Head: This file is binary. Base: This file is binary.",
	"Base: ",
	"total unresolved references.",
	"12345678901 unresolved references.",
	"1 unresolved reference in refund files.",
	"1 HTTP call to /refunds is only known at run time.",
	"1 HTTP call are only known at run time.",
	'The adapter "return total" failed on this file.',
])("the reason %j stays on the machine", async (reason) => {
	for (const policy of ["metadata-only", "full-analysis"] as const) {
		const sent = await reasonSent(reason, policy);
		expect(sent.reason).toBe(STAYS);
		expect(sent.withheld).toBeGreaterThan(0);
	}
});

test("a reason of 1 MiB is read in under a second", () => {
	for (const part of [
		"This file is binary. ",
		// Two adapters write this one.
		"The parser couldn't read part of this file. ",
		"1 ",
		"1",
		"Base: ",
		"12 files couldn't be read",
	]) {
		const start = performance.now();
		expect(isOwnReason(`${part.repeat((1024 * 1024) / part.length)}!`)).toBe(false);
		expect(performance.now() - start).toBeLessThan(1000);
	}
});
