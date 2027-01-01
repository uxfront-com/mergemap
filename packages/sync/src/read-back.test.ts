import type { ReviewAction, ReviewEvent } from "@mergemap/contracts";
import { behaviorAround, behaviorDigest } from "@mergemap/review";
import { expect, test } from "vitest";

import { fileIdsOf } from "./project";
import { readBack, unmarksElsewhere } from "./read-back";
import { pinPullRequest } from "./service";
import { temporaryStore } from "./store-support";
import {
	act,
	answer,
	behaviorOn,
	commentOn,
	connectTo,
	decide,
	exampleManifest,
	examplePull,
	HOSTED_REVIEW,
	LOCAL_REVIEW,
	markOn,
	pull,
	standIn,
	syncTo,
} from "./test-support";

const read = async (hosted: Awaited<ReturnType<typeof standIn>>, after = 0) => {
	const service = connectTo(hosted);
	return readBack({
		service,
		pinned: await pinPullRequest(service, pull),
		localPolicy: "full-analysis",
		accountId: "user_1",
		review: {
			reviewId: LOCAL_REVIEW,
			manifest: await exampleManifest(),
			behaviorChanges: [],
			evidence: [],
			patterns: [],
		},
		after,
	});
};

test.each(["metadata-only", "structured-evidence", "selective-source", "full-analysis"])(
	"C12 under %s the account's events come back as local, and another person's as theirs",
	async (policy) => {
		const store = await temporaryStore();
		const hosted = await standIn({ policy });
		const manifest = await exampleManifest();
		const fileId = manifest.files[0]?.fileId ?? "";
		const actions: Array<ReviewAction> = [
			commentOn(manifest, "Is this rounded twice?"),
			markOn(manifest),
			{ kind: "unmark-file", fileId },
			decide("Looks right."),
		];
		await act(store, manifest, ...actions);
		await syncTo(hosted, store, manifest);
		const [sent] = hosted.manifests();
		await connectTo(hosted, "user_2").reviews.send(HOSTED_REVIEW, {
			operationId: "op_theirs",
			snapshotId: sent?.snapshotId ?? "",
			action: { kind: "unmark-file", fileId: sent?.files[0]?.fileId ?? "" },
		});

		const { events, cursor } = await read(hosted);

		expect(cursor).toBe(5);
		expect(events.map(({ actorId }) => actorId)).toEqual([...Array(4).fill("local"), "user_2"]);
		for (const event of events) {
			expect(event).toMatchObject({
				reviewId: LOCAL_REVIEW,
				snapshotId: "snap_local",
				comparisonId: manifest.comparison.id,
			});
		}
		expect(events[0]?.action).toEqual(actions[0]);
		expect(events[1]?.action).toMatchObject({ kind: "mark-file", fileId });
		expect(events[2]?.action).toEqual(actions[2]);
		expect(events[4]?.action).toEqual({ kind: "unmark-file", fileId });
		expect((await read(hosted, 4)).events).toHaveLength(1);
	},
);

test("events come back under the local IDs of a comparison that is called otherwise here", async () => {
	const store = await temporaryStore();
	const hosted = await standIn();
	const manifest = await exampleManifest({}, { ...examplePull, repositoryId: "repo_local" });
	const comment = commentOn(manifest, "Is this rounded twice?");
	await act(store, manifest, comment);
	await syncTo(hosted, store, manifest);
	const service = connectTo(hosted);

	const { events } = await readBack({
		service,
		pinned: await pinPullRequest(service, pull),
		localPolicy: "full-analysis",
		accountId: "user_1",
		review: { reviewId: LOCAL_REVIEW, manifest, behaviorChanges: [], evidence: [], patterns: [] },
		after: 0,
	});

	expect(events).toMatchObject([
		{ comparisonId: manifest.comparison.id, snapshotId: "snap_local", action: comment },
	]);
});

test("C12 an event on another comparison or an unknown file keeps its own IDs", async () => {
	const hosted = await standIn();
	const manifest = await exampleManifest();
	const [knownFile = ""] = fileIdsOf(manifest, manifest.comparison).local.keys();
	const event = {
		sequence: 1,
		operationId: "op_old",
		snapshotId: "snap_old",
		action: { kind: "unmark-file", fileId: "file_old" },
		actorId: "user_1",
		reviewId: HOSTED_REVIEW,
		comparisonId: "cmp_old",
		at: "2026-01-05T10:00:00Z",
	};
	const events = [
		event,
		{ ...event, sequence: 2, comparisonId: manifest.comparison.id },
		// The ID of a file here, on a comparison that this manifest says nothing of.
		{ ...event, sequence: 3, action: { kind: "unmark-file", fileId: knownFile } },
	];
	hosted.before = ({ path }) =>
		path.endsWith("/events") ? Response.json({ events, cursor: 3 }) : undefined;

	expect((await read(hosted)).events).toEqual(
		events.map((it) => ({ ...it, actorId: "local", reviewId: LOCAL_REVIEW })),
	);
});

test.each([{ events: [{}], cursor: 1 }, { cursor: 1 }, { events: [], cursor: "1" }])(
	"an answer like %j is an error",
	async (document) => {
		const hosted = await standIn();
		hosted.before = ({ path }) => (path.endsWith("/events") ? Response.json(document) : undefined);
		await expect(read(hosted)).rejects.toThrow("The service can't be reached");
	},
);

/** The digest that the service's page marks a file with: that of the behavior it was sent. */
async function hostedDigest(hosted: Awaited<ReturnType<typeof standIn>>, fileId: string) {
	const shown = await hosted.shown();
	const file = shown.manifest.files.find((it) => it.fileId === fileId);
	return behaviorDigest(behaviorAround(shown, file ?? { ownerIds: [], fileId }));
}

test("a mark from the service has the digest of the behavior here, or reads as outdated", async () => {
	const hosted = await standIn({ policy: "metadata-only" });
	const manifest = await exampleManifest();
	const behaviorChanges = [behaviorOn(manifest)];
	const review = { reviewId: LOCAL_REVIEW, manifest, behaviorChanges, evidence: [], patterns: [] };
	await syncTo(hosted, await temporaryStore(), manifest, { behaviorChanges });
	const [sent] = hosted.manifests();
	const [first] = manifest.files;
	const fileId = sent?.files[0]?.fileId ?? "";
	const own = await behaviorDigest(behaviorAround(review, first ?? { ownerIds: [], fileId }));
	const current = await hostedDigest(hosted, fileId);
	// The service wasn't sent the description, so each side has its own digest.
	expect(current).not.toBe(own);
	const older = `sha256:${"5".repeat(64)}`;
	const service = connectTo(hosted);
	for (const [index, contextDigest] of [current, older, own].entries()) {
		await service.reviews.send(HOSTED_REVIEW, {
			operationId: `op_${index}`,
			snapshotId: sent?.snapshotId ?? "",
			action: { kind: "mark-file", fileId, contextDigest },
		});
	}

	const pinned = await pinPullRequest(service, pull);
	const digestsOf = async (localPolicy: unknown, of = review) =>
		(
			await readBack({ service, pinned, localPolicy, accountId: "user_1", review: of, after: 0 })
		).events.map(({ action }) => action.kind === "mark-file" && action.contextDigest);

	const outdated = `sha256:${"0".repeat(64)}`;
	expect(await digestsOf("full-analysis")).toEqual([own, outdated, outdated]);
	// A snapshot that can't be sent has no digest there.
	const unsendable = { ...review, manifest: { ...manifest, evidenceIds: ["ev_missing"] } };
	expect(await digestsOf("full-analysis", unsendable)).toEqual([outdated, outdated, outdated]);
});

/** The reviewer's work on the example's first commit, read by a run on the next one. */
async function readFromNext(path?: string) {
	const texts = path === undefined ? {} : { path };
	const repositoryId = "repo_local";
	let current = examplePull;
	const hosted = await standIn({ policy: "full-analysis", readPull: () => current });
	const manifest = await exampleManifest(texts, { ...examplePull, repositoryId });
	await syncTo(hosted, await temporaryStore(), manifest);
	const shown = (await hosted.shown()).manifest;
	current = { ...examplePull, head: "b".repeat(40) };
	const next = await exampleManifest(texts, { ...current, repositoryId });
	const service = connectTo(hosted);
	const pinned = await pinPullRequest(service, pull);
	const eventOf = (operationId: string, action: ReviewAction): ReviewEvent => ({
		sequence: 1,
		operationId,
		snapshotId: shown.snapshotId,
		action,
		actorId: "local",
		reviewId: LOCAL_REVIEW,
		comparisonId: shown.comparison.id,
		at: "2026-01-05T10:00:00Z",
	});
	hosted.requests.length = 0;
	return {
		hosted,
		manifest,
		shown,
		eventOf,
		unmarks: (
			events: Array<ReviewEvent>,
			{ saved, knownIds = [] }: { saved: "readable" | "gone" | "never"; knownIds?: Array<string> },
		) =>
			unmarksElsewhere({
				service,
				pinned,
				review: {
					reviewId: LOCAL_REVIEW,
					manifest: next,
					behaviorChanges: [],
					evidence: [],
					patterns: [],
				},
				earlier:
					saved === "never"
						? []
						: [
								{
									base: manifest.comparison.base,
									head: manifest.comparison.head,
									manifest: async () => (saved === "readable" ? manifest : undefined),
								},
							],
				events,
				knownIds: new Set(knownIds),
			}),
	};
}

test("late: C8 an unmark on an earlier comparison gets its local IDs, from here or by its path", async () => {
	const { hosted, manifest, shown, eventOf, unmarks } = await readFromNext();
	// The last one is a removed file, which has only its old path.
	const sent = shown.files.map(({ fileId }, place) =>
		eventOf(`op_${place}`, { kind: "unmark-file", fileId }),
	);
	const undo = eventOf("op_undo", { kind: "undo-group", batchId: "op_group" });
	const others = [
		eventOf("op_decide", decide("Looks right.")),
		eventOf("op_mark", { ...markOn(shown) }),
	];
	const { id: comparisonId } = manifest.comparison;
	const local = [
		...sent.map((event, place) => ({
			...event,
			comparisonId,
			action: { kind: "unmark-file", fileId: manifest.files[place]?.fileId },
		})),
		{ ...undo, comparisonId },
	];
	for (const [saved, requests] of [
		["readable", 0],
		["gone", 1],
		["never", 1],
	] as const) {
		hosted.requests.length = 0;
		expect(await unmarks([...sent, undo, ...others], { saved })).toEqual(local);
		expect(hosted.requests, saved).toHaveLength(requests);
	}
});

test("late: C8 a withheld name is found here, and is left out once the analysis is gone", async () => {
	const { manifest, shown, eventOf, unmarks } = await readFromNext(
		`src/ghp_${"a1B2".repeat(9)}.ts`,
	);
	const event = eventOf("op_1", { kind: "unmark-file", fileId: shown.files[0]?.fileId ?? "" });
	expect(await unmarks([event], { saved: "readable" })).toMatchObject([
		{ action: { fileId: manifest.files[0]?.fileId } },
	]);
	expect(await unmarks([event], { saved: "gone" })).toEqual([]);
});

test("late: C8 an unmark that the log has is given as it is, with no request", async () => {
	const { hosted, eventOf, unmarks } = await readFromNext();
	const event = eventOf("op_1", { kind: "unmark-file", fileId: "file_there" });
	expect(await unmarks([event], { saved: "never", knownIds: ["op_1"] })).toEqual([event]);
	expect(hosted.requests).toEqual([]);
});

test("late: C8 what the service can't name for good is left out, and a failed request is an error", async () => {
	const { hosted, shown, eventOf, unmarks } = await readFromNext();
	const event = eventOf("op_1", { kind: "unmark-file", fileId: shown.files[0]?.fileId ?? "" });
	const undo = eventOf("op_2", { kind: "undo-group", batchId: "op_group" });
	hosted.before = () => answer(404);
	expect(await unmarks([event, undo], { saved: "never" })).toEqual([]);
	// A service from before the parameter answers the latest comparison.
	const other = { ...shown, comparison: { ...shown.comparison, id: "cmp_other" } };
	hosted.before = () => Response.json({ manifest: other });
	expect(await unmarks([event], { saved: "never" })).toEqual([]);

	for (const response of [answer(503), answer(401), Response.json({ manifest: {} })]) {
		hosted.before = () => response;
		await expect(unmarks([event], { saved: "never" })).rejects.toThrow("The service");
	}
});
