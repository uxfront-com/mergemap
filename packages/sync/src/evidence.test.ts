import type {
	AnalyzerMessage,
	BehaviorChange,
	Evidence,
	ReviewAction,
	SnapshotManifest,
} from "@mergemap/contracts";
import { createRepository, useHome } from "@mergemap/git/test-support";
import { contextDigest, splitLines } from "@mergemap/review";
import {
	answerTo,
	coverageOf,
	draftOf,
	fileAt,
	findingSummaryOf,
} from "@mergemap/snapshot/test-support";
import { describe, expect, test } from "vitest";

import { evidenceIdsOf, fileIdsOf, MAX_ARTIFACT_BYTES } from "./project";
import type { Withheld } from "./project";
import { readBack } from "./read-back";
import { pinPullRequest } from "./service";
import { temporaryStore } from "./store-support";
import {
	act,
	behaviorOn,
	connectTo,
	exampleManifest,
	findingOn,
	LOCAL_REVIEW,
	pull,
	standIn,
	summaryOf,
	syncTo,
	withFindings,
} from "./test-support";
import type { StandIn } from "./test-support";
import { textProblem } from "./text";

const policies = [
	"metadata-only",
	"structured-evidence",
	"selective-source",
	"full-analysis",
] as const;

const resolve = (evidenceId: string): ReviewAction => ({ kind: "resolve-finding", evidenceId });
const reopen = (evidenceId: string): ReviewAction => ({ kind: "reopen-finding", evidenceId });

/** What a reader of the service can't see of the findings. */
const withheldIn = (withheld: Array<Withheld> = []) =>
	withheld.flatMap(({ field, id, reason }) => (field === "evidence" ? [`${id} ${reason}`] : []));

const uploadsOf = (hosted: StandIn, kind: string) =>
	hosted.requests.filter(
		({ method, path }) => method === "PUT" && path.includes(`/artifacts/${kind}/`),
	);

const anchorsOf = (records: Array<Evidence> | Array<BehaviorChange>) =>
	records.flatMap(({ anchors }) => anchors);

/** A line of source that the review cites, and that never leaves. */
const SOURCE = "export function drop() { return 'a line of private source'; }";

/** A description that cites a name and lines the head breaks, and one name it keeps. */
const describedAs = (word: string) =>
	`---\nscope: subsystem\nowner: jobs\n---\n\nIt [drops](../../src/jobs/run.ts#drop).\n\n## Lines\n\nSee [them](/src/jobs/run.ts#L2-L3).\n\n## Steady\n\n[It](/src/jobs/run.ts#steady) runs ${word}.\n`;

const tree = (run: string, word: string) => ({
	"codespace.json": JSON.stringify({
		version: 1,
		systems: [
			{ id: "core", name: "Core", subsystems: [{ id: "jobs", name: "Jobs", paths: ["src"] }] },
		],
	}),
	"src/jobs/run.ts": run,
	".mergemap/behavior/jobs.md": describedAs(word),
});

/** A real analysis of two commits, whose head breaks two citations and moves the lines of a third. */
async function analyzed() {
	useHome();
	const repository = createRepository();
	const old = `${SOURCE}\nexport const one = 1;\nexport const two = 2;\nexport const steady = 3;\n`;
	const base = repository.commit(tree(old, "once"));
	const head = repository.commit(tree("export const steady = 3;\n", "twice"), base);
	const draft = await draftOf(repository, base, head);
	const facts = (side: "old" | "new", names: Record<string, string>) => {
		const file = fileAt(draft, side, "src/jobs/run.ts");
		const content = side === "old" ? old : "export const steady = 3;\n";
		return [
			{
				type: "facts",
				requestId: "req_1",
				fileId: file.fileId,
				side,
				producer: { id: "toy", version: "1.0.0" },
				declarations: Object.entries(names).map(([name, line]) => ({
					name,
					kind: "value",
					span: { start: content.indexOf(line), end: content.indexOf(line) + line.length },
				})),
				references: [],
				edges: [],
			},
			coverageOf(file, { syntax: { status: "available" } }),
		] satisfies Array<AnalyzerMessage>;
	};
	const steady = "export const steady = 3;";
	const store = await temporaryStore();
	const { manifest, behaviorChanges, evidence } = await draft.finish(
		answerTo(draft, ...facts("old", { drop: SOURCE, steady }), ...facts("new", { steady })),
		store.snapshots,
	);
	const pulls = { repositoryId: "repo_1", targetTip: base, base, head };
	return { repository, store, manifest, behaviorChanges, evidence, readPull: () => pulls };
}

/** Each finding as it opens: its text, its files by their blobs, and its lines. */
const placesOf = (evidence: Array<Evidence>) =>
	evidence.map(({ summary, anchors }) => [
		summary,
		...anchors.map(({ blob, target }) => [blob, target]),
	]);

test("C13: the findings read back from the service open the lines they open here", async () => {
	const { repository, store, manifest, behaviorChanges, evidence, readPull } = await analyzed();
	expect(evidence.map(({ summary }) => summary)).toEqual([
		"The opening text of the subsystem `jobs` cites `drop`, which the head revision doesn't have.",
		"The section `lines` of the subsystem `jobs` cites lines 2 to 3 of a file that is shorter in the head revision.",
	]);
	const hosted = await standIn({ readPull });

	const { items } = await syncTo(hosted, store, manifest, {
		behaviorChanges,
		evidence,
		patterns: [],
	});

	expect(summaryOf(items)).toEqual([`${manifest.snapshotId} synced`]);
	expect(withheldIn(items[0]?.withheld)).toEqual([]);
	const shown = await hosted.shown();
	expect(placesOf(shown.evidence)).toEqual(placesOf(evidence));
	expect(shown.manifest.evidenceIds).toEqual(shown.evidence.map(({ id }) => id));
	const { local } = fileIdsOf(manifest, shown.manifest.comparison);
	const [sentAnchors, own] = [
		[...anchorsOf(shown.evidence), ...anchorsOf(shown.behaviorChanges)],
		[...anchorsOf(evidence), ...anchorsOf(behaviorChanges)],
	];
	expect(own).toHaveLength(4);
	expect(
		sentAnchors.map((anchor) => ({
			...anchor,
			comparisonId: manifest.comparison.id,
			fileId: local.get(anchor.fileId),
		})),
	).toEqual(own);
	for (const { blob, target } of sentAnchors) {
		if (target.kind !== "lines") {
			throw new Error("The anchor is on no line.");
		}
		const lines = splitLines(`${repository.git("cat-file", "-p", blob)}\n`);
		expect(await contextDigest(lines, target.startLine, target.endLine)).toBe(target.contextDigest);
	}
});

describe("C14: what leaves of a review with links and findings", () => {
	test.each(policies)("under %s it's no source, and the rest is counted", async (policy) => {
		const { store, manifest, behaviorChanges, evidence, readPull } = await analyzed();
		const hosted = await standIn({ policy, readPull });
		await act(store, manifest, resolve(evidence[0]?.id ?? ""));

		const { items } = await syncTo(hosted, store, manifest, {
			behaviorChanges,
			evidence,
			patterns: [],
		});

		const everything = JSON.stringify(hosted.requests);
		for (const kept of [
			SOURCE,
			"private source",
			"export const",
			...evidence.map(({ id }) => id),
		]) {
			expect(everything).not.toContain(kept);
		}
		const isStrict = policy === "metadata-only";
		const shown = await hosted.shown();
		expect(shown.evidence).toHaveLength(isStrict ? 0 : 2);
		expect(shown.manifest.evidenceIds).toHaveLength(isStrict ? 0 : 2);
		expect(uploadsOf(hosted, "evidence")).toHaveLength(isStrict ? 0 : 1);
		expect(withheldIn(items[0]?.withheld)).toEqual(
			isStrict ? ["finding_1 policy", "finding_2 policy"] : [],
		);
		expect(summaryOf(items)).toEqual([
			`${manifest.snapshotId} synced`,
			isStrict ? "op_1 restricted finding-not-synced" : "op_1 synced",
		]);
		if (isStrict) {
			for (const word of ["drop", "run.ts", "retries", "cites"]) {
				expect(everything).not.toContain(word);
			}
		}
	});

	test("a finding is sent with these fields and no other", async () => {
		const manifest = await exampleManifest();
		const finding = findingOn(manifest);
		const [anchor] = finding.anchors;
		const widened = {
			...finding,
			unheardOf: "MARKER",
			anchors: finding.anchors.map((on) => ({
				...on,
				unheardOf: "MARKER",
				target: { ...on.target, more: "MARKER" },
			})),
		};
		const hosted = await standIn();
		const local = withFindings(manifest, [finding]);
		await syncTo(hosted, await temporaryStore(), local, { evidence: [widened] });

		const [upload] = uploadsOf(hosted, "evidence");
		const [sent] = JSON.parse(upload?.body ?? "[]");
		expect(Object.keys(sent).sort()).toEqual([
			"anchors",
			"id",
			"kind",
			"recordedAt",
			"revision",
			"source",
			"summary",
		]);
		expect(sent.anchors).toEqual([{ ...anchor, fileId: hosted.manifests()[0]?.files[0]?.fileId }]);
		expect(sent.id).not.toBe(finding.id);
		expect(hosted.bodies()).not.toContain("MARKER");
	});

	test("one that can't leave is left out whole, and listed with its reason", async () => {
		const manifest = await exampleManifest();
		const [anchor] = findingOn(manifest).anchors;
		const evidence = [
			findingOn(manifest, { id: "ev_a", summary: "return total" }),
			findingOn(manifest, { id: "ev_b", summary: "The password is hunter2!" }),
			findingOn(manifest, { id: "ev_c", summary: "a ".repeat(40_000) }),
			findingOn(manifest, { id: "ev_d", kind: "hypothesis" }),
			findingOn(manifest, { id: "ev_e", revision: "a line of text" }),
			findingOn(manifest, { id: "ev_f", recordedAt: "a line of text" }),
			findingOn(manifest, { id: "ev_g", anchors: [{ ...anchor!, fileId: "file_gone" }] }),
			findingOn(manifest, { id: "a line of text" }),
		];
		const hosted = await standIn();
		const { items } = await syncTo(
			hosted,
			await temporaryStore(),
			withFindings(manifest, evidence),
			{ evidence },
		);
		expect(withheldIn(items[0]?.withheld)).toEqual([
			"finding_1 shape",
			"finding_2 secret",
			"finding_3 too-long",
			"finding_4 policy",
			"finding_5 shape",
			"finding_6 shape",
			"finding_7 not-in-snapshot",
		]);
		const shown = await hosted.shown();
		expect(shown.evidence).toHaveLength(1);
		expect(shown.manifest.evidenceIds).toEqual([shown.evidence[0]?.id]);
		for (const kept of ["return total", "hunter2", "a line of text"]) {
			expect(hosted.bodies()).not.toContain(kept);
		}
	});

	test("all of them together hold what the service takes, and the rest is listed", async () => {
		const manifest = await exampleManifest();
		const summary = "It is paid once. ".repeat(3800).trim();
		const evidence = Array.from({ length: 200 }, (_, index) =>
			findingOn(manifest, { id: `ev_${index}`, summary }),
		);
		const hosted = await standIn();
		const { items } = await syncTo(
			hosted,
			await temporaryStore(),
			withFindings(manifest, evidence),
			{ evidence },
		);
		const [upload] = uploadsOf(hosted, "evidence");
		const size = Buffer.byteLength(upload?.body ?? "");
		expect(size).toBeLessThanOrEqual(MAX_ARTIFACT_BYTES);
		expect(size).toBeGreaterThan(MAX_ARTIFACT_BYTES - 100_000);
		const { evidence: shown } = await hosted.shown();
		expect(shown.length + withheldIn(items[0]?.withheld).length).toBe(200);
	});
});

const readFrom = async (hosted: StandIn, manifest: SnapshotManifest, evidence: Array<Evidence>) => {
	const service = connectTo(hosted);
	return readBack({
		service,
		pinned: await pinPullRequest(service, pull),
		localPolicy: "full-analysis",
		accountId: "user_1",
		review: { reviewId: LOCAL_REVIEW, manifest, behaviorChanges: [], evidence, patterns: [] },
		after: 0,
	});
};

test("a resolve and a reopen reach the service, and come back under the ID they have here", async () => {
	const example = await exampleManifest();
	// Two that only their local IDs tell apart.
	const evidence = [findingOn(example), findingOn(example, { id: "ev_twin" })];
	const manifest = withFindings(example, evidence);
	const store = await temporaryStore();
	const actions = [resolve("ev_twin"), resolve("ev_local"), reopen("ev_local")];
	await act(store, manifest, ...actions);
	const hosted = await standIn();

	const { items } = await syncTo(hosted, store, manifest, { evidence });

	expect(items.map(({ state }) => state)).toEqual(Array(4).fill("synced"));
	const [first, second] = (await hosted.shown()).evidence.map(({ id }) => id);
	expect(first).not.toBe(second);
	expect((await hosted.events()).map(({ action }) => action)).toEqual([
		resolve(second ?? ""),
		resolve(first ?? ""),
		reopen(first ?? ""),
	]);
	const { events } = await readFrom(hosted, manifest, evidence);
	expect(events.map(({ action }) => action)).toEqual(actions);
	const [unknown] = (await readFrom(hosted, manifest, [])).events;
	expect(unknown?.action).toEqual(resolve(second ?? ""));
});

test("a finding has one ID on the service, whatever else is withheld", async () => {
	const example = await exampleManifest();
	const twin = (summary: string) => [
		findingOn(example, { id: "ev_first", summary }),
		findingOn(example),
	];
	const idsOf = async (evidence: Array<Evidence>) => {
		const hosted = await standIn();
		await syncTo(hosted, await temporaryStore(), withFindings(example, evidence), { evidence });
		return (await hosted.shown()).manifest.evidenceIds;
	};
	const both = await idsOf(twin("It is paid once."));
	expect(both).toHaveLength(2);
	expect(await idsOf(twin("return total"))).toEqual(both.slice(1));
});

test("a resolve of a finding that is withheld stays here, and is sent once the finding is", async () => {
	const example = await exampleManifest();
	const evidence = [findingOn(example)];
	const manifest = withFindings(example, evidence);
	const store = await temporaryStore();
	await act(store, manifest, resolve("ev_local"), resolve("ev_gone"));
	const hosted = await standIn({ policy: "metadata-only" });

	expect(summaryOf((await syncTo(hosted, store, manifest, { evidence })).items)).toEqual([
		"snap_local synced",
		"op_1 restricted finding-not-synced",
		"op_2 restricted finding-not-synced",
	]);
	expect(await hosted.events()).toEqual([]);

	hosted.policy = "structured-evidence";
	expect(summaryOf((await syncTo(hosted, store, manifest, { evidence })).items)).toEqual([
		"snap_local synced",
		"op_1 synced",
		"op_2 restricted finding-not-synced",
	]);
	expect(await hosted.events()).toHaveLength(1);
});

test("a changed finding is sent again, and the same one isn't", async () => {
	const example = await exampleManifest();
	const hosted = await standIn();
	const store = await temporaryStore();
	const send = async (evidence: Array<Evidence>) => {
		const manifest = withFindings(example, evidence);
		await syncTo(hosted, store, manifest, { evidence });
		return (await hosted.shown()).evidence.map(({ summary }) => summary);
	};
	const [first, second] = ["It is paid once.", "It is paid twice."].map((summary) =>
		findingOn(example, { summary }),
	) as [Evidence, Evidence];

	expect(await send([first])).toEqual([first.summary]);
	expect(await send([second])).toEqual([second.summary]);
	expect(uploadsOf(hosted, "evidence")).toHaveLength(2);
	// Each content has an operation of its own, so neither had to be told that its run is over.
	expect(hosted.to(/\/runs$/)).toHaveLength(2);
	await send([second]);
	expect(uploadsOf(hosted, "evidence")).toHaveLength(2);
	// The first one's run is over, so what comes back needs another.
	expect(await send([first])).toEqual([first.summary]);
	expect(await send([])).toEqual([]);
});

test("a finding keeps its ID on the service when another one comes before it", async () => {
	const manifest = await exampleManifest();
	const { comparison } = manifest;
	const fileIds = fileIdsOf(manifest, comparison);
	const [anchor] = findingOn(manifest).anchors;
	const other = findingOn(manifest, {
		id: "ev_other",
		anchors: [{ ...anchor!, target: { kind: "file" } }],
	});
	const idIn = (evidence: Array<Evidence>) =>
		evidenceIdsOf(evidence, comparison, fileIds).sent.get("ev_local");
	expect(idIn([other, findingOn(manifest)])).toBe(idIn([findingOn(manifest)]));
});

test("a finding's time is sent in UTC", async () => {
	const manifest = await exampleManifest();
	const evidence = [findingOn(manifest, { recordedAt: "2026-01-05T11:00:00+02:00" })];
	const hosted = await standIn();
	await syncTo(hosted, await temporaryStore(), withFindings(manifest, evidence), { evidence });
	expect((await hosted.shown()).evidence[0]?.recordedAt).toBe("2026-01-05T09:00:00.000Z");
});

test("a run names both files, and the behavior changes go first", async () => {
	const example = await exampleManifest();
	const evidence = [findingOn(example)];
	const hosted = await standIn();
	await syncTo(hosted, await temporaryStore(), withFindings(example, evidence), {
		evidence,
		behaviorChanges: [behaviorOn(example)],
	});
	const [completion] = hosted.to(/\/complete$/);
	const { artifacts }: { artifacts: Array<{ kind: string }> } = JSON.parse(completion?.body ?? "");
	expect(artifacts.map(({ kind }) => kind)).toEqual(["behavior-change", "evidence"]);
});

const otherVersion = () =>
	Response.json(
		{
			code: "incompatible_schema_version",
			message: "SERVER WORDS",
			found: "5.0.0",
			supported: "4.0.0",
		},
		{ status: 409 },
	);

test("a service of another version fails the report with a reason of its own, at once", async () => {
	const hosted = await standIn();
	const store = await temporaryStore();
	const manifest = await exampleManifest();
	hosted.before = ({ path }) => (path.endsWith("/complete") ? otherVersion() : undefined);

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual(["snap_local failed incompatible-version"]);
	expect(hosted.to(/complete$/)).toHaveLength(1);
});

test("a report of another version that the service shows is replaced", async () => {
	const hosted = await standIn();
	const store = await temporaryStore();
	const manifest = await exampleManifest();
	await syncTo(hosted, store, manifest);
	hosted.before = ({ method, path }) =>
		method === "GET" && path.endsWith("/reviews/hosted_1") ? otherVersion() : undefined;

	const { items } = await syncTo(hosted, store, manifest);

	expect(summaryOf(items)).toEqual(["snap_local synced"]);
	expect(hosted.to(/complete$/)).toHaveLength(2);
});

const lines = (startLine: number, endLine: number) => ({
	part: { kind: "lines", startLine, endLine } as const,
});

test("B1: a finding's summary is sent, in every form", () => {
	const names = ["drop", "Runner.stop", "$drop_2", "_a", "constructor", "default", "if"];
	const sections = ["retries", "if", "return", "v1.2_x", "1-2", "a--b", "ungewöhnlich", ":intro"];
	const owners = [
		["subsystem", "jobs"],
		["system", "core"],
		["file", "src/jobs/run.ts"],
		["file", "packages/x-y/src/a_b.test.ts"],
		["system", "the core"],
		["subsystem", "the jobs"],
		["file", "a file.ts"],
	] as const;
	const cited = [
		...[...names, "a name"].map((name) => [{ part: { kind: "name", name } }, "name"] as const),
		[lines(12, 12), "lines"],
		[lines(10, 14), "lines"],
		[{}, "file"],
	] as const;
	const summaries = sections.flatMap((id) =>
		owners.flatMap(([scope, owner]) =>
			cited.map(([place, missing]) => findingSummaryOf({ id, scope, owner }, place, missing)),
		),
	);
	expect(new Set(summaries).size).toBe(616);
	expect(summaries.filter((text) => textProblem("behavior", text) !== undefined)).toEqual([]);
});
