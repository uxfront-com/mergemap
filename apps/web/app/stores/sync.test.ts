import { files, madeUpReview } from "@mergemap/api/made-up-review";
import { createPinia } from "pinia";
import { expect, test, vi } from "vitest";
import { createApp } from "vue";

import { madeUpGroup, withGroups } from "../review/group-test-support";
import { liveReviews } from "../review/live-provider";
import { madeUpCommand } from "../review/live-support";
import type { LocalSync } from "../review/local-routes";
import { reviewProviderKey, useReviewStore } from "./review";
import { useSyncStore } from "./sync";
import { useWorkStore } from "./work";

type Item = LocalSync["items"][number];

/** A local review with a group, whose actions stand with the service as a test says. */
async function groupThat(standing: Pick<Item, "state" | "reason">) {
	const command = await madeUpCommand(withGroups(await madeUpReview(), [madeUpGroup()]));
	command.setSync((operationIds) => ({
		isSharing: true,
		signInNeeded: false,
		items: operationIds.map((id): Item => ({ kind: "event", id, ...standing })),
	}));
	const pinia = createPinia();
	createApp({})
		.use(pinia)
		.provide(reviewProviderKey, liveReviews(command.fetchAs("user_1")));
	const [work, sync] = [useWorkStore(pinia), useSyncStore(pinia)];
	await useReviewStore(pinia).open("rev_1");
	await vi.waitFor(() => expect(work.isRead).toBe(true));
	await vi.waitFor(() => expect(sync.isTracked).toBe(true));
	const marked = await work.markGroup({ pattern: madeUpGroup(), reviewed: [], unreviewed: [] });
	return { work, sync, batchId: marked?.ok ? marked.batchId : "" };
}

test("group: C12 a file of a group that the service can't take reads as not shared, and why", async () => {
	const { work, sync, batchId } = await groupThat({
		state: "restricted",
		reason: "groups-not-taken",
	});
	const held = {
		state: "restricted",
		reason: "The service can't take the marks of a group yet, so they stay on this machine.",
	};
	await vi.waitFor(() => expect(sync.ofBatch(batchId, true)).toMatchObject(held));
	expect(sync.ofMark(files.changed, true)).toEqual(held);
	expect(sync.ofMark(files.lost, true)).toEqual(held);
	// Its marks are on this machine, so nothing says that the group wasn't marked.
	expect(sync.failuresOf(madeUpGroup())).toEqual([]);
	expect(sync.unmarkedGroups).toEqual([]);

	// A file marked by hand since is its own, and no part of the group.
	await work.mark(files.lost);
	await vi.waitFor(() => expect(sync.ofMark(files.lost, true)?.item).toBeDefined());

	await work.undoGroup(batchId);
	await vi.waitFor(() => expect(sync.ofMark(files.changed, false)).toEqual(held));
});

test("group: C12 a file reads as shared only once its group is", async () => {
	const pending = await groupThat({ state: "pending" });
	expect(pending.sync.ofMark(files.changed, true)?.state).toBe("pending");
	const synced = await groupThat({ state: "synced" });
	await vi.waitFor(() =>
		expect(synced.sync.ofMark(files.changed, true)).toEqual({ state: "synced" }),
	);
	expect(synced.sync.ofMark("file_other", false)).toBeUndefined();
});
