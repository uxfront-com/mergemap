import type { FileChange, FilePatch } from "@mergemap/contracts";
import { isActive } from "@mergemap/review";
import { createPinia } from "pinia";
import { expect, test, vi } from "vitest";
import { createApp } from "vue";

import { batchesOf, incompleteFiles, previewGroup } from "../review/groups";
import { NotSavedError } from "../review/provider";
import type { Review, ReviewProvider } from "../review/provider";
import {
	anchorAt,
	atComparison,
	inMemory,
	madeUpReview,
	memoryStorage,
} from "../review/test-support";
import { usePatchStore } from "./patch";
import { reviewProviderKey, useReviewStore } from "./review";
import { isSamePlace, useWorkStore } from "./work";

const digest = `sha256:${"0".repeat(64)}`;

/** The made-up review with a pattern over two of its files. */
function grouped(id = "review", files: (file: FileChange) => FileChange = (file) => file): Review {
	const made = madeUpReview(id);
	return {
		...made,
		manifest: { ...made.manifest, files: made.manifest.files.map(files) },
		patterns: [
			{
				id: "cmp_1/rule",
				ruleId: "rule",
				ruleVersion: "1",
				comparisonId: "cmp_1",
				manifestDigest: digest,
				candidates: ["file_a", "file_shared"],
				matches: [
					{ fileId: "file_a", occurrences: 1 },
					{ fileId: "file_shared", occurrences: 1 },
				],
				exceptions: [],
			},
		],
	};
}

function storesOn(provider: ReviewProvider) {
	const pinia = createPinia();
	createApp({ render: () => null })
		.use(pinia)
		.provide(reviewProviderKey, provider);
	return {
		reviews: useReviewStore(pinia),
		work: useWorkStore(pinia),
		patches: usePatchStore(pinia),
	};
}
async function open(review: Review, storage = memoryStorage()) {
	const stores = storesOn(inMemory([review], storage));
	await stores.reviews.open(review.id);
	await vi.waitFor(() => expect(stores.work.isRead).toBe(true));
	return stores;
}
const patternOf = ({ patterns: [pattern] }: Review) => {
	if (pattern === undefined) {
		throw new Error("The review has no pattern.");
	}
	return pattern;
};

test("C13: the toggle marks a file and takes its mark off, once for each click", async () => {
	const { work } = await open(grouped());
	await work.toggleMark("file_a");
	expect([...work.marked]).toEqual(["file_a"]);
	await work.toggleMark("file_a");
	expect([...work.marked]).toEqual([]);
	// Two clicks before the first is saved are still one on and one off.
	await Promise.all([work.toggleMark("file_a"), work.toggleMark("file_a")]);
	expect([...work.marked]).toEqual([]);
	const operations = work.marks.flatMap(({ history }) => history.map((event) => event.operationId));
	expect(new Set(operations).size).toBe(4);
});

test("C13: the toggle takes off a mark that a group made", async () => {
	const review = grouped();
	const { work } = await open(review);
	await work.markGroup(previewGroup(patternOf(review), work.marked));
	await work.toggleMark("file_a");
	expect([...work.marked]).toEqual(["file_shared"]);
	expect(batchesOf(patternOf(review), work.marks)).toMatchObject([{ count: 1 }]);
});

test("C15: undo leaves a mark made by hand, and is offered while one of its marks is active", async () => {
	const review = grouped();
	const pattern = patternOf(review);
	const { work } = await open(review);
	await work.mark("file_a");
	const preview = previewGroup(pattern, work.marked);
	expect(preview).toMatchObject({ reviewed: ["file_a"], unreviewed: ["file_shared"] });
	expect(await work.markGroup(preview)).toMatchObject({
		ok: true,
		inserted: [{ fileId: "file_shared" }],
	});
	const [batch] = batchesOf(pattern, work.marks);
	expect(batch?.count).toBe(1);
	expect(await work.undoGroup(batch?.batchId ?? "")).toMatchObject({ ok: true, removed: 1 });
	expect([...work.marked]).toEqual(["file_a"]);
	expect(batchesOf(pattern, work.marks)).toEqual([{ ...batch, count: 0 }]);
	expect(batchesOf({ ...pattern, manifestDigest: "another" }, work.marks)).toEqual([]);
});

test("C15: a stale preview marks nothing, and asks for a new one", async () => {
	const review = grouped();
	const { work } = await open(review);
	const shown = previewGroup(patternOf(review), work.marked);
	const old = { ...shown.pattern, manifestDigest: `sha256:${"1".repeat(64)}` };
	const stale = { ok: false, reason: "stale-preview" };
	expect(await work.markGroup({ ...shown, pattern: old })).toMatchObject(stale);
	const gone = { ...shown.pattern, id: "cmp_1/gone" };
	expect(await work.markGroup({ ...shown, pattern: gone })).toMatchObject(stale);
	expect(work.marks).toEqual([]);
	expect(await work.markGroup(shown)).toMatchObject({ ok: true });
});

test.each([{ patch: "truncated" }, { coverage: "partial" }] as const)(
	"C15: a group with a file whose change isn't complete offers no batch: %o",
	(part) => {
		const review = grouped("review", (file) =>
			file.fileId === "file_shared" ? { ...file, ...part } : file,
		);
		expect(incompleteFiles(patternOf(review), review.manifest.files)).toEqual(["file_shared"]);
		expect(incompleteFiles(patternOf(grouped()), grouped().manifest.files)).toEqual([]);
	},
);

test("C9: each side of a line, and the whole file, keeps its own draft", async () => {
	const { work } = await open(grouped());
	const newLine = anchorAt("file_a", 4);
	const oldLine =
		newLine.target.kind === "lines"
			? { ...newLine, target: { ...newLine.target, side: "old" as const } }
			: newLine;
	await work.keepDraft(newLine, "New.");
	await work.keepDraft(oldLine, "Old.");
	await work.keepDraft(anchorAt("file_a"), "File.");
	await work.keepDraft(anchorAt("file_shared", 4), "Other file.");
	await work.keepDraft(newLine, "Newer.");
	expect(work.notes.drafts.map(({ body }) => body)).toEqual([
		"Old.",
		"File.",
		"Other file.",
		"Newer.",
	]);
	await work.addComment(newLine, "Sent.");
	await work.keepDraft(oldLine, "  ");
	expect(work.notes.drafts.map(({ body }) => body)).toEqual(["File.", "Other file."]);
	expect(work.notes.comments).toMatchObject([{ body: "Sent.", anchor: newLine }]);
	expect(isSamePlace(anchorAt("file_a"), newLine)).toBe(false);
});

test("a removed comment can come back as it was", async () => {
	const { work } = await open(grouped());
	await work.addComment(anchorAt("file_a", 4), "Keep me.");
	const [comment] = work.notes.comments;
	if (comment === undefined) {
		throw new Error("The comment wasn't added.");
	}
	await work.removeComment(comment.id);
	expect(work.notes.comments).toEqual([]);
	await work.restoreComment(comment);
	expect(work.notes.comments).toEqual([comment]);
});

test("C16: the decision has the revision it was made on, and a later one takes its place", async () => {
	const storage = memoryStorage();
	const { work } = await open(grouped(), storage);
	await work.decide("comment", "Looks fine.");
	await work.decide("approve", "");
	const decision = { kind: "approve", body: "", comparisonId: "cmp_1", head: "3".repeat(40) };
	expect(work.notes.decision).toMatchObject(decision);
	const later = await open(grouped(), storage);
	expect(later.work.notes.decision).toMatchObject(decision);
});

test("each review has its own work, and shows none before it's read", async () => {
	const { reviews, work } = storesOn(inMemory([grouped("one"), grouped("two")]));
	await reviews.open("one");
	expect(work.isRead).toBe(false);
	await vi.waitFor(() => expect(work.isRead).toBe(true));
	// The review changes while the mark is being saved.
	const marking = work.mark("file_a");
	await reviews.open("two");
	expect([...work.marked]).toEqual([]);
	await marking;
	await vi.waitFor(() => expect(work.isRead).toBe(true));
	expect([...work.marked]).toEqual([]);
	await reviews.open("one");
	await vi.waitFor(() => expect(work.marks.filter(isActive)).toHaveLength(1));
});

const patch = (fileId: string): FilePatch => ({
	comparisonId: "cmp_1",
	fileId,
	patchDigest: digest,
	content: { kind: "hunks", hunks: [] },
});
test("a diff that answers after another file was opened is dropped, and one that failed says so", async () => {
	const review = madeUpReview();
	const logged = vi.spyOn(console, "error").mockImplementation(() => {});
	const calls: Array<{ answer(patch: FilePatch): void; fail(error: Error): void }> = [];
	const { patches } = storesOn({
		...inMemory([review]),
		patch: () =>
			new Promise((resolve, reject) => {
				calls.push({ answer: resolve, fail: reject });
			}),
	});

	const first = patches.open(review, "file_a");
	const second = patches.open(review, "file_shared");
	calls[1]?.answer(patch("file_shared"));
	await second;
	calls[0]?.answer(patch("file_a"));
	await first;
	expect(patches.state).toMatchObject({ status: "ready", patch: { fileId: "file_shared" } });

	const third = patches.open(review, "file_a");
	expect(patches.state.status).toBe("loading");
	calls[2]?.fail(new Error("The network is down."));
	await third;
	expect(patches.state.status).toBe("failed");
	expect(logged).toHaveBeenCalledOnce();
	logged.mockRestore();
});

const refuse = () => Promise.reject(new NotSavedError("This wasn't saved."));

test("earlier: C11 text that wasn't saved stays off the same line of another comparison", async () => {
	const { history: _, ...before } = madeUpReview("review", "cmp_1");
	const provider = inMemory([before, atComparison("cmp_2")]);
	const { reviews, work } = storesOn({
		...provider,
		work: { ...provider.work, keepDraft: refuse },
	});
	await reviews.open("review", "cmp_1");
	expect(await work.keepDraft(anchorAt("file_a", 4), "About the old code.")).toBe(false);
	expect(work.unsaved).toMatchObject([{ fileId: "file_a", body: "About the old code." }]);

	await reviews.open("review", "cmp_2");
	expect(work.unsaved).toEqual([]);
	await work.keepDraft(anchorAt("file_a", 4), "About the new code.");
	// It's still the other comparison's.
	await reviews.open("review", "cmp_1");
	expect(work.unsaved.map(({ body }) => body)).toEqual(["About the old code."]);
});
