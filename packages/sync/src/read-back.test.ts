import type { ReviewAction } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { fileIdsOf } from "./project";
import { readBack } from "./read-back";
import { pinPullRequest } from "./service";
import { temporaryStore } from "./store-support";
import {
	act,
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
		accountId: "user_1",
		review: { reviewId: LOCAL_REVIEW, manifest: await exampleManifest(), evidence: [] },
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
		accountId: "user_1",
		review: { reviewId: LOCAL_REVIEW, manifest, evidence: [] },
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
