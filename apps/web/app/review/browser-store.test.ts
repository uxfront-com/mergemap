import type { ReviewMark } from "@mergemap/contracts";
import { isActive, markFile } from "@mergemap/review";
import type { MarkRequest, MarkScope, MarkStore } from "@mergemap/review";
import { markStoreCases } from "@mergemap/review/mark-store-cases";
import { describe, expect, test } from "vitest";

import { browserLock, browserStore } from "./browser-store";
import type { Locks } from "./browser-store";
import type { Notes } from "./provider";
import { anchorAt, madeUpReview, memoryStorage } from "./test-support";

const { scope, manifest } = madeUpReview();
const [marksKey, notesKey] = ["marks", "notes"].map(
	(name) => `mergemap:1:${name}:review:user_1:cmp_1`,
) as [string, string];

const request = (operationId: string): MarkRequest & { contextDigest: string } => ({
	reviewId: scope.reviewId,
	reviewerId: scope.reviewerId,
	actorId: "user_1",
	operationId,
	at: "2026-01-05T10:00:00Z",
	contextDigest: `sha256:${"5".repeat(64)}`,
});

/** Marks the review's file at an index by hand. */
const mark = (store: MarkStore, index: number): Promise<ReviewMark> => {
	const file = manifest.files[index];
	if (file === undefined) {
		throw new Error(`The review has no file ${index}.`);
	}
	return markFile(request(`op_${index}`), file, scope.comparisonId, store);
};
const marksIn = (store: MarkStore, given: MarkScope = scope): Promise<Array<ReviewMark>> =>
	store.transaction(given, (marks) => marks.list());

const everyNote: Notes = {
	comments: [
		{ id: "c_1", anchor: anchorAt("file_a", 4), body: "Why 4?", at: "2026-01-05T10:00:00Z" },
	],
	drafts: [{ anchor: anchorAt("file_a"), body: "“Half a\u2028thought” \u{1F600}" }],
	decision: {
		kind: "request-changes",
		body: "Two things.",
		comparisonId: "cmp_1",
		head: "3".repeat(40),
		at: "2026-01-05T11:00:00Z",
	},
	resolvedFindings: [{ evidenceId: "ev_two", at: "2026-01-05T12:00:00Z" }],
};
const draft = (body: string) => (notes: Notes) => ({
	...notes,
	drafts: [...notes.drafts, { anchor: anchorAt("file_a"), body }],
});

const open = (
	storage: Pick<Storage, "getItem" | "setItem"> = memoryStorage(),
	recorded: Array<ReviewMark> = [],
) =>
	browserStore(
		() => storage,
		browserLock(undefined),
		() => recorded,
	);

describe("shared mark cases", () => {
	markStoreCases(async () => ({
		store: open().marks,
		reviewId: "rev_1",
		reviewerId: "user_1",
		otherId: "user_2",
	}));
});

test("C17: a second store on the same storage reads back marks, comments, drafts and decision", async () => {
	const storage = memoryStorage();
	const first = open(storage);
	const made = await mark(first.marks, 0);
	expect(await first.notes.update(scope, () => everyNote)).toEqual(everyNote);
	expect(first.saving.value).toBe(true);

	const second = open(storage);

	expect(await marksIn(second.marks)).toEqual([made]);
	expect(await second.notes.read(scope)).toEqual(everyNote);
	expect(second.saving.value).toBe(true);
	expect([...storage.texts.keys()].sort()).toEqual([marksKey, notesKey]);
	expect(JSON.parse(storage.texts.get(marksKey) ?? "")).toEqual([made]);
	expect(JSON.parse(storage.texts.get(notesKey) ?? "")).toEqual(everyNote);
});

test("each part of a key is encoded, so no two scopes share one", async () => {
	const storage = memoryStorage();
	const { notes } = open(storage);
	await notes.update({ reviewId: "a:b", reviewerId: "c", comparisonId: "é/d" }, draft("one"));

	expect([...storage.texts.keys()]).toEqual(["mergemap:1:notes:a%3Ab:c:%C3%A9%2Fd"]);
	expect(await notes.read({ reviewId: "a", reviewerId: "b:c", comparisonId: "é/d" })).toEqual({
		comments: [],
		drafts: [],
	});
});

test("a scope with nothing saved starts from the recorded marks, and reading saves nothing", async () => {
	const recorded = await mark(open().marks, 0);
	const storage = memoryStorage();
	const { marks, notes } = open(storage, [recorded]);

	expect(await marksIn(marks)).toEqual([recorded]);
	expect(await notes.read(scope)).toEqual({ comments: [], drafts: [] });
	expect(storage.texts.size).toBe(0);

	const added = await mark(marks, 1);
	expect(await marksIn(open(storage, []).marks)).toEqual([recorded, added]);
});

/** Web Locks for the stores of two tabs: one holder of a name at a time. */
function sharedLocks() {
	const names: Array<string> = [];
	const last = new Map<string, Promise<void>>();
	const locks: Locks = {
		request(name, work) {
			names.push(name);
			const next = (last.get(name) ?? Promise.resolve()).then(work);
			last.set(
				name,
				next.then(
					() => {},
					() => {},
				),
			);
			return next;
		},
	};
	return { names, locks };
}

test("two stores on one storage lose none of each other's work", async () => {
	const storage = memoryStorage();
	const { names, locks } = sharedLocks();
	const [one, two] = [1, 2].map(() =>
		browserStore(
			() => storage,
			browserLock(locks),
			() => [],
		),
	) as [ReturnType<typeof open>, ReturnType<typeof open>];

	await Promise.all([
		mark(one.marks, 0),
		mark(two.marks, 1),
		mark(one.marks, 2),
		...Array.from({ length: 10 }, (_, index) =>
			(index % 2 === 0 ? one : two).notes.update(scope, draft(String(index))),
		),
	]);

	for (const { marks, notes } of [one, two]) {
		expect((await marksIn(marks)).filter(isActive)).toHaveLength(3);
		expect((await notes.read(scope)).drafts.map(({ body }) => body)).toEqual(
			Array.from({ length: 10 }, (_, index) => String(index)),
		);
	}
	expect(new Set(names)).toEqual(new Set([marksKey, notesKey]));
});

test("a page the browser gives no lock to still changes one thing after another", async () => {
	const denied: Locks = { request: () => Promise.reject(new Error("Locks are denied.")) };
	for (const locks of [undefined, denied]) {
		const storage = memoryStorage();
		const { notes, saving } = browserStore(
			() => storage,
			browserLock(locks),
			() => [],
		);
		await Promise.all(["a", "b", "c"].map((body) => notes.update(scope, draft(body))));
		expect((await notes.read(scope)).drafts.map(({ body }) => body)).toEqual(["a", "b", "c"]);
		expect(saving.value).toBe(true);
	}
});

test("a change that throws under the browser's lock runs once, and the next one runs", async () => {
	const { locks } = sharedLocks();
	const storage = memoryStorage();
	const { notes } = browserStore(
		() => storage,
		browserLock(locks),
		() => [],
	);
	let runs = 0;
	const failing = notes.update(scope, () => {
		runs += 1;
		throw new Error("No.");
	});
	await expect(failing).rejects.toThrow("No.");
	expect(runs).toBe(1);
	expect((await notes.update(scope, draft("after"))).drafts).toHaveLength(1);
});

test("a write that throws still succeeds, and the work stays until the page closes", async () => {
	const storage = memoryStorage();
	const saved = await mark(open(storage).marks, 0);
	const before = storage.texts.get(marksKey);
	let full = true;
	const { marks, notes, saving } = open({
		...storage,
		setItem: (key, text) => {
			if (full) {
				throw new Error("QuotaExceededError");
			}
			storage.setItem(key, text);
		},
	});
	expect(await marksIn(marks)).toEqual([saved]);
	expect(saving.value).toBe(true);

	const second = await mark(marks, 1);
	expect(saving.value).toBe(false);
	expect((await notes.update(scope, draft("kept"))).drafts).toHaveLength(1);
	const third = await mark(marks, 2);

	expect(await marksIn(marks)).toEqual([saved, second, third]);
	expect((await notes.read(scope)).drafts).toHaveLength(1);
	expect(storage.texts.get(marksKey)).toBe(before);

	// Room again doesn't put this page's older work over what another tab has saved since.
	full = false;
	await notes.update(scope, draft("later"));
	expect(saving.value).toBe(false);
	expect(storage.texts.has(notesKey)).toBe(false);
	expect((await notes.read(scope)).drafts.map(({ body }) => body)).toEqual(["kept", "later"]);
});

const blocked = (): never => {
	throw new Error("SecurityError");
};

test.each([
	["the storage itself", blocked],
	["each read", () => ({ getItem: blocked, setItem: blocked })],
])("storage that is blocked keeps the work in memory: %s", async (_, storage) => {
	const recorded = await mark(open().marks, 0);
	const { marks, notes, saving } = browserStore(storage, browserLock(undefined), () => [recorded]);
	expect(saving.value).toBe(true);
	expect(await marksIn(marks)).toEqual([recorded]);
	expect(saving.value).toBe(false);

	const added = await mark(marks, 1);
	expect(await marksIn(marks)).toEqual([recorded, added]);
	expect(await notes.update(scope, () => everyNote)).toEqual(everyNote);
	expect(await notes.read(scope)).toEqual(everyNote);
});

const [comment] = everyNote.comments;

test.each<[string, string]>([
	["not JSON", "{"],
	["empty", ""],
	["null", "null"],
	["an object", "{}"],
	["a list of something else", "[{}]"],
])("marks it can't read are never overwritten: %s", async (_, text) => {
	const recorded = await mark(open().marks, 0);
	const storage = memoryStorage();
	storage.setItem(marksKey, text);
	const { marks, notes, saving } = open(storage, [recorded]);

	expect(await marksIn(marks)).toEqual([recorded]);
	expect(saving.value).toBe(false);
	const added = await mark(marks, 1);
	expect(await marksIn(marks)).toEqual([recorded, added]);
	expect(storage.texts.get(marksKey)).toBe(text);

	// Notes have a text of their own, so they're still saved.
	await notes.update(scope, draft("saved"));
	expect(storage.texts.has(notesKey)).toBe(true);
	expect(saving.value).toBe(false);
});

test.each<[string, unknown]>([
	["a list", []],
	["no drafts", { comments: [] }],
	["a comment with no ID", { comments: [{ ...comment, id: undefined }], drafts: [] }],
	["a comment with no anchor", { comments: [{ ...comment, anchor: {} }], drafts: [] }],
	["a draft that is text", { comments: [], drafts: ["text"] }],
	["an unknown decision", { ...everyNote, decision: { ...everyNote.decision, kind: "maybe" } }],
	["a decision on no revision", { ...everyNote, decision: { kind: "approve", body: "" } }],
	["resolved findings that aren't a list", { ...everyNote, resolvedFindings: {} }],
	["a resolved finding with no time", { ...everyNote, resolvedFindings: [{ evidenceId: "ev" }] }],
	["a decision that is null", { ...everyNote, decision: null }],
])("notes it can't read are never overwritten: %s", async (_, document) => {
	const text = JSON.stringify(document);
	const storage = memoryStorage();
	storage.setItem(notesKey, text);
	const { notes, saving } = open(storage);

	expect(await notes.read(scope)).toEqual({ comments: [], drafts: [] });
	expect(saving.value).toBe(false);
	await notes.update(scope, draft("kept"));
	expect((await notes.read(scope)).drafts).toHaveLength(1);
	expect(storage.texts.get(notesKey)).toBe(text);
});

test("changing what a read returned changes nothing that is kept", async () => {
	const { notes } = browserStore(blocked, browserLock(undefined), () => []);
	await notes.update(scope, draft("kept"));
	(await notes.read(scope)).drafts.pop();
	expect((await notes.read(scope)).drafts).toHaveLength(1);
});
