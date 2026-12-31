import "fake-indexeddb/auto";
import { IDBFactory as MemoryFactory } from "fake-indexeddb";
import { expect, test } from "vitest";

import { hostedStore } from "./hosted-store";
import type { ActionRow, DraftRow } from "./hosted-store";

const draft: DraftRow = {
	accountId: "user_1",
	workspaceId: "ws_1",
	projectId: "prj_1",
	reviewId: "rev_1",
	comparisonId: "cmp_1",
	fileId: "file_1",
	line: { side: "new", number: 2 },
	body: "Why 3?",
};
const { accountId, workspaceId, projectId, reviewId, comparisonId } = draft;
const owner = { accountId, workspaceId, projectId, reviewId };
const action: ActionRow = {
	...owner,
	comparisonId,
	operationId: "op_1",
	snapshotId: "snap_1",
	action: { kind: "decide", decision: "approve", body: "" },
	order: 1,
	at: "2026-01-05T10:00:00.000Z",
	policy: "metadata-only",
	isSent: false,
};

const blocked = (): IDBFactory => {
	throw new DOMException("The page may not use storage.", "SecurityError");
};

/** Writes a row past the store, as a build of another version may have. */
async function writeRaw<Row>(factory: IDBFactory, table: string, row: Row): Promise<void> {
	const opened = factory.open("mergemap");
	await new Promise((resolve) => {
		opened.addEventListener("success", resolve);
	});
	const transaction = opened.result.transaction(table, "readwrite");
	transaction.objectStore(table).put(row);
	await new Promise((resolve) => {
		transaction.addEventListener("complete", resolve);
	});
	opened.result.close();
}

test("C5 a draft is there for the next page, and nothing of it once it's emptied", async () => {
	const factory = new MemoryFactory();
	await hostedStore(() => factory).keepDraft(draft);
	const next = hostedStore(() => factory);
	expect(await next.drafts({ ...owner, comparisonId })).toMatchObject([draft]);
	await next.keepDraft({ ...draft, body: "  " });
	expect(await next.drafts(owner)).toEqual([]);
});

test.each(["accountId", "workspaceId", "projectId", "reviewId", "comparisonId"] as const)(
	"C5 a draft isn't found under another %s",
	async (field) => {
		const factory = new MemoryFactory();
		const store = hostedStore(() => factory);
		await store.keepDraft(draft);
		const other = { ...owner, comparisonId, [field]: "another" };
		expect(await store.drafts(other)).toEqual([]);
		await store.keepDraft({ ...draft, ...other, body: "Another text." });
		expect(await store.drafts({ ...owner, comparisonId })).toMatchObject([{ body: "Why 3?" }]);
		expect(await store.drafts(other)).toMatchObject([{ body: "Another text." }]);
	},
);

test("C5 an account whose ID starts like another's shares nothing with it", async () => {
	const store = hostedStore(() => new MemoryFactory());
	await store.keepDraft({ ...draft, accountId: "user_10" });
	expect(await store.drafts(owner)).toEqual([]);
	await store.forget("user_1");
	expect(await store.unsent("user_10")).toEqual([{ reviewId: "rev_1", count: 1 }]);
});

test("C5 a browser that refuses storage keeps the draft for the page, and says so", async () => {
	const store = hostedStore(blocked);
	expect(store.saving.value).toBe(true);
	await store.keepDraft(draft);
	await store.changeActions(owner, () => ({ put: [action] }));
	expect(store.saving.value).toBe(false);
	expect(await store.drafts(owner)).toMatchObject([draft]);
	expect(await store.actions(owner)).toEqual([action]);
	await store.changeActions(owner, (rows) => ({ remove: rows }));
	expect(await store.actions(owner)).toEqual([]);
});

test("C5 a row that isn't what it says is left out and left alone, and the page can tell", async () => {
	const factory = new MemoryFactory();
	const store = hostedStore(() => factory);
	await store.changeActions(owner, () => ({ put: [action] }));
	const broken = [
		{ ...action, operationId: "op_2", action: { kind: "delete-everything" } },
		{ ...action, operationId: "op_3", order: "first" },
		{ ...action, operationId: "op_4", failure: null },
		{ ...action, operationId: "op_5", failure: { kind: "toString" } },
	];
	for (const row of broken) {
		await writeRaw(factory, "actions", row);
	}
	await writeRaw(factory, "drafts", { ...draft, place: "x", line: { side: "up", number: 1 } });
	expect(await store.actions(owner)).toEqual([action]);
	expect(store.hasUnreadable.value).toBe(true);
	expect(await store.drafts(owner)).toEqual([]);
	expect(await store.unsent("user_1")).toEqual([{ reviewId: "rev_1", count: 6 }]);
	await store.forget("user_1");
	expect(await store.unsent("user_1")).toEqual([]);
});

test("C5 two pages that change the actions at once lose none of them", async () => {
	const factory = new MemoryFactory();
	const pages = [hostedStore(() => factory), hostedStore(() => factory)];
	await Promise.all(
		Array.from({ length: 20 }, async (_, index) =>
			pages[index % 2]?.changeActions(owner, (rows) => ({
				put: [{ ...action, operationId: `op_${index}`, order: rows.length + 1 }],
			})),
		),
	);
	const orders = (await pages[0]?.actions(owner))?.map(({ order }) => order);
	expect(orders).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
});

test("C7 forgetting one review leaves the account's others", async () => {
	const store = hostedStore(() => new MemoryFactory());
	await store.keepDraft(draft);
	await store.keepDraft({ ...draft, reviewId: "rev_2" });
	await store.keepDraft({ ...draft, accountId: "user_2" });
	await store.changeActions(owner, () => ({ put: [action] }));
	expect(await store.unsent("user_1")).toEqual([
		{ reviewId: "rev_1", count: 2 },
		{ reviewId: "rev_2", count: 1 },
	]);
	await store.forget("user_1", "rev_1");
	expect(await store.unsent("user_1")).toEqual([{ reviewId: "rev_2", count: 1 }]);
	expect(await store.unsent("user_2")).toEqual([{ reviewId: "rev_1", count: 1 }]);
});

test("C7 a browser that can't delete says so", async () => {
	const store = hostedStore(blocked);
	await store.keepDraft(draft);
	await expect(store.forget("user_1")).rejects.toThrow("The page may not use storage.");
});

test("C7 what a page holds itself, with no storage, goes too", async () => {
	const store = hostedStore(blocked);
	await store.keepDraft(draft);
	await store.changeActions(owner, () => ({ put: [action] }));
	expect(await store.drafts(owner)).toHaveLength(1);
	await store.forget("user_1").catch(() => {});
	expect(await store.drafts(owner)).toEqual([]);
	expect(await store.actions(owner)).toEqual([]);
});
