import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { EventsAnswer } from "@mergemap/api";
import { readSnapshotManifest, validate } from "@mergemap/contracts";
import type { Pattern, ReviewAction, ReviewMark, SnapshotManifest } from "@mergemap/contracts";
import { exceptionReasons, isActive, manifestDigest } from "@mergemap/review";
import type { LocalStore } from "@mergemap/sqlite";
import { expect, test } from "vitest";

import { policies } from "./policy";
import { fileIdsOf } from "./project";
import { readBack } from "./read-back";
import { pinPullRequest } from "./service";
import { temporaryStore } from "./store-support";
import {
	act,
	answer,
	connectTo,
	HOSTED_REVIEW,
	LOCAL_REVIEW,
	pull,
	standIn,
	summaryOf,
	syncTo,
} from "./test-support";
import type { StandIn } from "./test-support";

// The recorded review of 340 files, where one group has 131 matches and the other 33 and two
// near-matches.

const recorded = join(import.meta.dirname, "../../../fixtures/scale/patterns");
const read = (path: string) => JSON.parse(readFileSync(join(recorded, path), "utf8"));
const manifest = readSnapshotManifest(read("snapshot-manifest.json"));
const patterns = readdirSync(join(recorded, "pattern")).map((file): Pattern => {
	const result = validate("pattern", read(`pattern/${file}`));
	if (!result.ok) {
		throw new Error(`${file} isn't a pattern.`);
	}
	return result.value;
});
const first = <T>([item]: Array<T>): T => {
	if (item === undefined) {
		throw new Error("The list is empty.");
	}
	return item;
};
const guides = first(patterns);
const index = first(patterns.slice(1));
const notTaken = "restricted groups-not-taken";
const byHand = "file_output_042";

const reading = "sha256:".padEnd(71, "5");
const markFile = (fileId: string): ReviewAction => ({
	kind: "mark-file",
	fileId,
	contextDigest: reading,
});
const unmarkFile = (fileId: string): ReviewAction => ({ kind: "unmark-file", fileId });
const markGroup = ({ id: patternId, manifestDigest: digest }: Pattern): ReviewAction => ({
	kind: "mark-group",
	patternId,
	manifestDigest: digest,
});
const undoGroup = (batchId: string): ReviewAction => ({ kind: "undo-group", batchId });

/** A service on the recorded pull request, and a store of this machine. */
async function setUp({
	marksGroups = true,
	policy = "full-analysis",
}: { marksGroups?: unknown; policy?: string } = {}) {
	const hosted = await standIn({ policy, readPull: () => manifest.comparison });
	hosted.marksGroups = marksGroups;
	return { hosted, store: await temporaryStore() };
}
/** One sync of the review, and what became of each action. */
async function sync(
	hosted: StandIn,
	store: LocalStore,
	groups = patterns,
	on: SnapshotManifest = manifest,
) {
	const { items } = await syncTo(hosted, store, on, { patterns: groups });
	return summaryOf(items).slice(1);
}

const readEvents = async (hosted: StandIn, groups = patterns, after = 0): Promise<EventsAnswer> => {
	const service = connectTo(hosted);
	return readBack({
		service,
		pinned: await pinPullRequest(service, pull),
		localPolicy: "full-analysis",
		accountId: "user_1",
		review: {
			reviewId: LOCAL_REVIEW,
			manifest,
			behaviorChanges: [],
			evidence: [],
			patterns: groups,
		},
		after,
	});
};
const activeIn = (marks: Array<ReviewMark>): Array<string> =>
	marks.flatMap((mark) => (isActive(mark) ? [mark.fileId] : [])).sort();
/** The files marked here once what the service has came back, as the command takes it in. */
async function markedHere(hosted: StandIn, store: LocalStore, groups = patterns) {
	const { id: comparisonId } = manifest.comparison;
	const scope = { reviewId: LOCAL_REVIEW, reviewerId: "local", comparisonId };
	const { events, cursor } = await readEvents(hosted, groups);
	await store.reviews.takeIn(
		scope,
		{ serviceReviewId: HOSTED_REVIEW, after: 0, events, cursor },
		{ files: manifest.files, patterns: groups },
	);
	return store.reviews.transaction(LOCAL_REVIEW, (held) =>
		held.marks.transaction(scope, async (marks) => activeIn(await marks.list())),
	);
}
/** The files marked on the service, by the IDs they have here. */
async function markedThere(hosted: StandIn) {
	const { marks, manifest: sent } = await hosted.shown();
	const { local } = fileIdsOf(manifest, sent.comparison);
	return activeIn(marks.map((mark) => ({ ...mark, fileId: local.get(mark.fileId) ?? "" })));
}
/** What the reviewer does on the hosted page. */
async function actThere(hosted: StandIn, operationId: string, action: ReviewAction) {
	const { snapshotId } = (await hosted.shown()).manifest;
	await connectTo(hosted).reviews.send(HOSTED_REVIEW, { operationId, snapshotId, action });
}
const occurrencesOf = ({ matches }: Pattern): number =>
	matches.reduce((sum, { occurrences }) => sum + occurrences, 0);

test("group: C9 both groups arrive with their numbers, on files that were sent", async () => {
	const { hosted, store } = await setUp();
	await sync(hosted, store);

	const shown = await hosted.shown();
	expect(
		shown.patterns.map((group) => [
			group.matches.length,
			occurrencesOf(group),
			group.exceptions.length,
		]),
	).toEqual([
		[131, 178, 0],
		[33, 304, 2],
	]);
	const sent = new Set(shown.manifest.files.map(({ fileId }) => fileId));
	const { local } = fileIdsOf(manifest, shown.manifest.comparison);
	for (const [place, group] of shown.patterns.entries()) {
		const { candidates, matches, exceptions, comparisonId } = group;
		const named = [...candidates, ...[...matches, ...exceptions].map(({ fileId }) => fileId)];
		expect(named.filter((fileId) => !sent.has(fileId))).toEqual([]);
		expect(comparisonId).toBe(shown.manifest.comparison.id);
		expect(candidates).toEqual([...candidates].sort());
		const here = patterns[place];
		expect(new Map(matches.map((it) => [local.get(it.fileId), it.occurrences]))).toEqual(
			new Map(here?.matches.map((it) => [it.fileId, it.occurrences])),
		);
		expect(new Map(exceptions.map((it) => [local.get(it.fileId), it.reason]))).toEqual(
			new Map(here?.exceptions.map((it) => [it.fileId, it.reason])),
		);
	}
	expect(shown.manifest.patternSearch).toBe("complete");
});

test("group: C9 a group that can't be built is left out and listed, and the rest is sent", async () => {
	const { hosted, store } = await setUp();
	const elsewhere = { ...guides, candidates: [...guides.candidates, "file_elsewhere"] };
	const unplain = { ...index, id: "pattern_in_words", ruleId: "a rule\nin words" };
	const { items } = await syncTo(hosted, store, manifest, {
		patterns: [elsewhere, unplain, index],
	});

	expect(items[0]).toMatchObject({
		state: "synced",
		withheld: [
			{ field: "pattern", id: "pattern_1", reason: "not-in-snapshot" },
			{ field: "pattern", id: "pattern_2", reason: "shape" },
		],
	});
	expect((await hosted.shown()).patterns.map(({ id }) => id)).toEqual(["pattern_3"]);

	await act(store, manifest, markGroup(elsewhere), markGroup(index));
	expect(await sync(hosted, store, [elsewhere, unplain, index])).toEqual([
		"op_1 restricted group-not-in-snapshot",
		"op_2 synced",
	]);
});

test.each(policies)(
	"group: C10 under %s nothing sent holds a local ID, an edit, a digest of either or a withheld name",
	async (policy) => {
		const { hosted, store } = await setUp({ policy });
		const secret = "The name secretOfThisFile isn't in the rule.";
		const told = {
			...index,
			exceptions: index.exceptions.map((it) => ({ ...it, reason: secret })),
		};
		await act(store, manifest, markGroup(guides), undoGroup("op_1"), markGroup(told));
		const sent = [guides, told];
		const { items } = await syncTo(hosted, store, manifest, { patterns: sent });
		expect(items.map(({ state }) => state)).toEqual(Array(4).fill("synced"));

		const bytes = hosted.requests.map(({ path, body }) => `${path}\n${body}`).join("\n");
		const words = [guides.id, index.id, guides.manifestDigest, index.manifestDigest, secret];
		const digests = sent.map(({ transformation }) =>
			createHash("sha256").update(JSON.stringify(transformation)).digest("hex").slice(0, 12),
		);
		expect(sent.map(({ id }) => id.split("/").at(-1))).toEqual(digests);
		const edits = ["transformation", "](../index.md#term-", "](./index.md#term-", "guide: ../"];
		const names =
			policy === "metadata-only" ? manifest.files.map((file) => file.newPath ?? "") : [];
		const localIds = manifest.files.map(({ fileId }) => fileId);
		for (const text of [...words, ...digests, ...edits, ...names, ...localIds]) {
			expect(text).not.toBe("");
			expect(bytes.includes(text), text).toBe(false);
		}
		expect((await hosted.shown()).patterns[1]?.exceptions.map(({ reason }) => reason)).toEqual(
			Array(2).fill("The reason stays on the machine that made this review."),
		);
	},
);

test("group: C10 each of Mergemap's own reasons is sent as it is", async () => {
	const { hosted, store } = await setUp({ policy: "metadata-only" });
	const reasons = Object.values(exceptionReasons);
	const files = index.candidates.slice(0, reasons.length);
	const group = {
		...index,
		candidates: files,
		matches: [],
		exceptions: files.map((fileId, place) => ({ fileId, reason: reasons[place] ?? "" })),
	};
	await sync(hosted, store, [group]);
	const [sent] = (await hosted.shown()).patterns;
	expect(new Set(sent?.exceptions.map(({ reason }) => reason))).toEqual(new Set(reasons));
});

test("group: C11 a sent digest is the one made from what was sent, and a repeat gives the same", async () => {
	const { hosted, store } = await setUp();
	await sync(hosted, store);
	const shown = await hosted.shown();
	const patchDigests = new Map(
		shown.manifest.files.map(({ fileId, patchDigest }) => [fileId, patchDigest]),
	);
	for (const group of shown.patterns) {
		const tried = group.candidates.map((fileId) => ({
			fileId,
			patchDigest: patchDigests.get(fileId) ?? "",
		}));
		expect(group.manifestDigest).toBe(await manifestDigest(group, tried));
	}

	const again = await setUp();
	await sync(again.hosted, again.store);
	expect((await again.hosted.shown()).patterns).toEqual(shown.patterns);
	// The service has it already, so another sync from nothing uploads nothing.
	const uploads = hosted.requests.filter(({ method }) => method === "PUT").length;
	await sync(hosted, store);
	expect(hosted.requests.filter(({ method }) => method === "PUT")).toHaveLength(uploads);
});

test("group: C11 other groups, or another end of the search, are another report", async () => {
	const { hosted, store } = await setUp();
	await sync(hosted, store);
	await sync(hosted, store, [index]);
	expect((await hosted.shown()).patterns).toHaveLength(1);
	// The report was sent before, and it isn't the one that shows.
	await sync(hosted, store);
	expect((await hosted.shown()).patterns).toHaveLength(2);
	const late = { ...manifest, patternSearch: "out-of-time" as const };
	await sync(hosted, store, [], late);
	const { manifest: shown, patterns: groups } = await hosted.shown();
	expect([groups, shown.patternSearch]).toEqual([[], "out-of-time"]);
	// And back again, which is a run of its own.
	await sync(hosted, store);
	expect((await hosted.shown()).patterns).toHaveLength(2);
});

test.each([undefined, false, "true"])(
	"group: C12 while the service answers marksGroups as %j, a group stays here and says why",
	async (marksGroups) => {
		const { hosted, store } = await setUp({ marksGroups });
		hosted.marksGroups = marksGroups;
		await act(
			store,
			manifest,
			markFile(byHand),
			markGroup(guides),
			undoGroup("op_2"),
			markGroup(index),
		);
		expect(await sync(hosted, store)).toEqual([
			"op_1 synced",
			`op_2 ${notTaken}`,
			`op_3 ${notTaken}`,
			`op_4 ${notTaken}`,
		]);
		expect(hosted.to(/events$/)).toHaveLength(1);
		expect(hosted.requests.filter(({ path }) => path === "/api/v1/me")).toHaveLength(1);
		expect(await sync(hosted, store)).toHaveLength(3);

		// It's in the log, so a service that learns to take them gets them.
		hosted.marksGroups = true;
		expect(await sync(hosted, store)).toEqual(["op_2 synced", "op_3 synced", "op_4 synced"]);
		expect(await markedThere(hosted)).toHaveLength(34);
	},
);

const isQuestion = ({ path }: { path: string }) => path === "/api/v1/me";
test("group: C12 a service with no such question doesn't take them, and one that fails is asked again", async () => {
	const { hosted, store } = await setUp();
	await act(store, manifest, markGroup(guides), markFile("file_page_012"));
	hosted.before = (request) => (isQuestion(request) ? answer(404) : undefined);
	expect(await sync(hosted, store)).toEqual([`op_1 ${notTaken}`, "op_2 synced"]);
	hosted.before = (request) => (isQuestion(request) ? answer(503) : undefined);
	expect(await sync(hosted, store)).toEqual(["op_1 pending"]);
	hosted.before = () => undefined;
	expect(await sync(hosted, store)).toEqual(["op_1 synced"]);
});

test("group: C12 nobody asks about groups when none waits", async () => {
	const { hosted, store } = await setUp();
	await act(store, manifest, markFile(byHand));
	await sync(hosted, store);
	expect(hosted.requests.some(({ path }) => path === "/api/v1/me")).toBe(false);
});

test("group: C12 a group that isn't the open review's holds nothing back", async () => {
	const { hosted, store } = await setUp();
	const older = { ...guides, manifestDigest: `sha256:${"0".repeat(64)}` };
	await act(store, manifest, markGroup(older), markFile(byHand));
	expect(await sync(hosted, store)).toEqual([
		"op_1 restricted group-not-in-snapshot",
		"op_2 synced",
	]);
});

test("group: C12 a mark by hand waits behind a held group of its file, and no other one does", async () => {
	const { hosted, store } = await setUp({ marksGroups: false });
	await act(
		store,
		manifest,
		markGroup(guides),
		unmarkFile("file_output_001"),
		markFile("file_page_012"),
		undoGroup("op_1"),
		// Behind op_2, though the group is undone.
		markFile("file_output_001"),
		markFile("file_output_002"),
	);
	expect(await sync(hosted, store)).toEqual([
		`op_1 ${notTaken}`,
		`op_2 ${notTaken}`,
		"op_3 synced",
		`op_4 ${notTaken}`,
		`op_5 ${notTaken}`,
		"op_6 synced",
	]);
	hosted.marksGroups = true;
	expect(await sync(hosted, store)).toEqual(Array.from([1, 2, 4, 5], (at) => `op_${at} synced`));
	const marked = ["file_output_001", "file_output_002", "file_page_012"];
	expect(await markedThere(hosted)).toEqual(marked);
	expect(await markedHere(hosted, store)).toEqual(marked);
});

test("group: C12 an undo waits with a group that the service refused, whatever for", async () => {
	const { hosted, store } = await setUp();
	await act(store, manifest, markGroup(guides), undoGroup("op_1"));
	hosted.before = ({ body }) => (body.includes("mark-group") ? answer(400) : undefined);
	expect(await sync(hosted, store)).toEqual(["op_1 failed refused", "op_2 failed refused"]);
	expect(hosted.to(/events$/)).toHaveLength(1);
});

test("group: C13 a group marked here and undone here ends the same on the service", async () => {
	const { hosted, store } = await setUp();
	await act(store, manifest, markFile(byHand), markGroup(guides));
	expect(await sync(hosted, store)).toEqual(["op_1 synced", "op_2 synced"]);
	expect(await markedThere(hosted)).toHaveLength(131);
	expect(await markedHere(hosted, store)).toHaveLength(131);

	await act(store, manifest, undoGroup("op_2"));
	expect(await sync(hosted, store)).toEqual(["op_3 synced"]);
	expect(await markedThere(hosted)).toEqual([byHand]);
	expect(await markedHere(hosted, store)).toEqual([byHand]);
});

test("group: C13 a file that only the service had marked by hand stays marked on both", async () => {
	const { hosted, store } = await setUp();
	await sync(hosted, store);
	const { manifest: sent } = await hosted.shown();
	const sentId = fileIdsOf(manifest, sent.comparison).sent.get(byHand) ?? "";
	await actThere(hosted, "op_there", markFile(sentId));

	await act(store, manifest, markGroup(guides));
	await sync(hosted, store);
	await act(store, manifest, undoGroup("op_1"));
	await sync(hosted, store);
	expect(await markedThere(hosted)).toEqual([byHand]);
	expect(await markedHere(hosted, store)).toEqual([byHand]);
});

test("group: C13 a group marked and undone on the service comes home", async () => {
	const { hosted, store } = await setUp();
	await act(store, manifest, markFile(byHand));
	await sync(hosted, store);
	const group = first((await hosted.shown()).patterns);
	await actThere(hosted, "op_there", markGroup(group));
	expect(await markedThere(hosted)).toHaveLength(131);
	expect((await readEvents(hosted)).events.at(-1)?.action).toEqual(markGroup(guides));
	expect(await markedHere(hosted, store)).toHaveLength(131);

	await actThere(hosted, "op_back", undoGroup("op_there"));
	expect(await markedThere(hosted)).toEqual([byHand]);
	expect(await markedHere(hosted, store)).toEqual([byHand]);
});

test("group: C13 a group on the service that isn't sent now keeps its own IDs", async () => {
	const { hosted, store } = await setUp();
	await sync(hosted, store);
	const group = first((await hosted.shown()).patterns);
	await actThere(hosted, "op_there", markGroup(group));
	const { events } = await readEvents(hosted, [index]);
	expect(events.at(-1)?.action).toEqual(markGroup(group));
});

test("group: C13 a group that the open review no longer lists is never sent, so both sides agree", async () => {
	const { hosted, store } = await setUp();
	await act(store, manifest, markFile(byHand), markGroup(guides));
	await sync(hosted, store, patterns.slice(1));
	// The reviewer takes the one mark off on the service meanwhile.
	const { manifest: sent } = await hosted.shown();
	const sentId = fileIdsOf(manifest, sent.comparison).sent.get(byHand) ?? "";
	await actThere(hosted, "op_there", unmarkFile(sentId));
	expect(await sync(hosted, store, patterns.slice(1))).toEqual([
		"op_2 restricted group-not-in-snapshot",
	]);
	expect(hosted.to(/events$/)).toHaveLength(2);
	expect(await markedThere(hosted)).toEqual([]);
	expect(await markedHere(hosted, store, patterns.slice(1))).toEqual([]);
});

test("group: C13 a group that an earlier sync got through is settled, though it isn't listed any more", async () => {
	const { hosted, store } = await setUp();
	await act(store, manifest, markGroup(guides));
	// The service has it, and the answer never comes.
	hosted.after = async ({ body }, response) =>
		body.includes("mark-group") ? answer(503) : response;
	expect(await sync(hosted, store)).toEqual(["op_1 pending"]);
	hosted.after = async (_request, response) => response;
	expect(await sync(hosted, store, [index])).toEqual(["op_1 synced"]);
});
