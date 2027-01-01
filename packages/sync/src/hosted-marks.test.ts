import type { ReviewAction, ReviewMark } from "@mergemap/contracts";
import { behaviorAround, behaviorDigest, ruleDigest, ruleVersions } from "@mergemap/review";
import { expect, test } from "vitest";

import { readHostedMarks } from "./hosted-marks";
import { pinPullRequest } from "./service";
import { temporaryStore } from "./store-support";
import {
	behaviorOn,
	connectTo,
	exampleManifest,
	examplePull,
	HOSTED_REVIEW,
	LOCAL_REVIEW,
	pull,
	standIn,
	syncTo,
} from "./test-support";

/** The example review on the service, under a policy, and how this machine reads its marks. */
async function sharedUnder(policy = "full-analysis", repositoryId = "repo_local") {
	const hosted = await standIn({ policy });
	const manifest = await exampleManifest({}, { ...examplePull, repositoryId });
	const behaviorChanges = [behaviorOn(manifest)];
	const review = { reviewId: LOCAL_REVIEW, manifest, behaviorChanges, evidence: [], patterns: [] };
	await syncTo(hosted, await temporaryStore(), manifest, { behaviorChanges });
	const service = connectTo(hosted);
	const pinned = await pinPullRequest(service, pull);
	const shown = await hosted.shown();
	const [first] = shown.manifest.files;
	const there = {
		fileId: first?.fileId ?? "",
		contextDigest: await behaviorDigest(
			behaviorAround(shown, first ?? { ownerIds: [], fileId: "" }),
		),
	};
	return {
		hosted,
		review,
		there,
		read: () =>
			readHostedMarks({
				service,
				pinned,
				localPolicy: "full-analysis",
				accountId: "user_1",
				review,
			}),
		act: (operationId: string, action: ReviewAction, user: "user_1" | "user_2" = "user_1") =>
			connectTo(hosted, user).reviews.send(HOSTED_REVIEW, {
				operationId,
				snapshotId: shown.manifest.snapshotId,
				action,
			}),
	};
}

test("late: C8 a mark comes back under the local IDs, and with the local digests", async () => {
	const { review, there, read, act } = await sharedUnder("structured-evidence");
	await act("op_1", { kind: "mark-file", ...there });
	await act("op_2", { kind: "mark-file", ...there }, "user_2");
	const [file] = review.manifest.files;
	expect(file?.fileId).not.toBe(there.fileId);
	expect(await read()).toEqual([
		{
			reviewId: LOCAL_REVIEW,
			reviewerId: "local",
			comparisonId: review.manifest.comparison.id,
			fileId: file?.fileId,
			patchDigest: file?.patchDigest,
			contextDigest: await behaviorDigest(
				behaviorAround(review, file ?? { ownerIds: [], fileId: "" }),
			),
			operationId: "op_1",
			history: [expect.objectContaining({ kind: "marked", operationId: "op_1", actorId: "local" })],
		},
	]);
});

test("late: C8 the rule of a group keeps its digest, and an unknown digest reads as outdated", async () => {
	const { hosted, there, read, act } = await sharedUnder();
	await act("op_1", { kind: "mark-file", ...there });
	const [[ruleId = "", version = ""] = []] = Object.entries(ruleVersions);
	const rule = await ruleDigest(ruleId, version);
	for (const [given, here] of [
		[rule, rule],
		[await ruleDigest(ruleId, "0"), `sha256:${"0".repeat(64)}`],
	] as const) {
		hosted.after = async ({ path }, response) => {
			if (!path.endsWith(HOSTED_REVIEW)) {
				return response;
			}
			const shown = await response.json();
			const marks = shown.marks.map((mark: ReviewMark) => ({ ...mark, contextDigest: given }));
			return Response.json({ ...shown, marks });
		};
		expect(await read()).toMatchObject([{ contextDigest: here }]);
	}
});

test("late: C8 an unmarked file, a withheld name and another comparison give no mark", async () => {
	const unmarked = await sharedUnder();
	await unmarked.act("op_1", { kind: "mark-file", ...unmarked.there });
	await unmarked.act("op_2", { kind: "unmark-file", fileId: unmarked.there.fileId });
	expect(await unmarked.read()).toEqual([]);

	const withheld = await sharedUnder("metadata-only");
	await withheld.act("op_1", { kind: "mark-file", ...withheld.there });
	expect(await withheld.read()).toEqual([]);

	const moved = await sharedUnder();
	await moved.act("op_1", { kind: "mark-file", ...moved.there });
	expect(await moved.read()).toHaveLength(1);
	const { manifest } = await moved.hosted.shown();
	const comparison = { ...manifest.comparison, id: "cmp_later" };
	moved.hosted.move({ ...manifest, snapshotId: "snap_later", comparison });
	expect(await moved.read()).toEqual([]);
});

test.each([{ reviewerId: "user_2" }, { comparisonId: "cmp_other" }])(
	"late: C8 a mark with %j isn't the reviewer's own here",
	async (fields) => {
		const { hosted, there, read, act } = await sharedUnder();
		await act("op_1", { kind: "mark-file", ...there });
		hosted.after = async (_request, response) => {
			const shown = await response.json();
			const marks = shown.marks.map((mark: ReviewMark) => ({ ...mark, ...fields }));
			return Response.json({ ...shown, marks });
		};
		expect(await read()).toEqual([]);
	},
);

test.each([
	["no marks", { marks: undefined }],
	["marks that are no list", { marks: {} }],
	["a mark that isn't one", { marks: [{ fileId: "file_1" }] }],
	["no manifest", { manifest: null }],
])("an answer with %s is an error", async (_what, fields) => {
	const { hosted, read } = await sharedUnder();
	hosted.after = async (_request, response) =>
		Response.json({ ...(await response.json()), ...fields });
	await expect(read()).rejects.toThrow("The service can't be reached");
});
