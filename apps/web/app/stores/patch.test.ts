import type { FilePatch } from "@mergemap/contracts";
import { createPinia } from "pinia";
import { expect, test, vi } from "vitest";
import { createApp, shallowRef } from "vue";

import { RestrictedError } from "../review/provider";
import type { ReviewProvider } from "../review/provider";
import { inMemory, madeUpReview } from "../review/test-support";
import { usePatchStore } from "./patch";
import { reviewProviderKey } from "./review";

const review = madeUpReview();
const [a, b, c] = review.manifest.files.map(({ fileId }) => fileId) as [string, string, string];
const patchOf = (fileId: string): FilePatch => ({
	comparisonId: "cmp_1",
	fileId,
	patchDigest: "",
	content: { kind: "hunks", hunks: [] },
});

/** The store on a provider that answers when a test says so. */
function storeOn() {
	const calls: Array<{
		fileId: string;
		signal?: AbortSignal;
		answer(): void;
		fail(error: unknown): void;
	}> = [];
	const lost = shallowRef<{ reviewId: string; message: string }>();
	const provider: ReviewProvider = {
		...inMemory([review]),
		lost,
		patch: (_, fileId, signal?: AbortSignal) =>
			new Promise((resolve, reject) => {
				calls.push({ fileId, signal, answer: () => resolve(patchOf(fileId)), fail: reject });
			}),
	};
	const pinia = createPinia();
	createApp({ render: () => null })
		.use(pinia)
		.provide(reviewProviderKey, provider);
	const asked = () => calls.map(({ fileId }) => fileId);
	const until = (count: number) => vi.waitFor(() => expect(calls).toHaveLength(count));
	return { calls, asked, until, lost, patches: usePatchStore(pinia) };
}
/** Waits until every answer that was given has been taken in. */
const settled = () =>
	new Promise((resolve) => {
		setTimeout(resolve);
	});
const isReady = (fileId: string) => ({ status: "ready", patch: { fileId } });

test("look-ahead: C3 nothing is loaded ahead before the open file has its diff", async () => {
	const { calls, asked, until, patches } = storeOn();
	void patches.open(review, a, [b, c]);
	await Promise.resolve();
	expect(asked()).toEqual([a]);
	calls[0]?.answer();
	await until(3);
	expect(asked()).toEqual([a, b, c]);
});

test("look-ahead: C4 a file that is ready opens at once, with no second request", async () => {
	const { calls, asked, until, patches } = storeOn();
	void patches.open(review, a, [b]);
	calls[0]?.answer();
	await until(2);
	calls[1]?.answer();
	await settled();
	void patches.open(review, b, []);
	expect(patches.state).toMatchObject(isReady(b));
	expect(asked()).toEqual([a, b]);
});

test("look-ahead: C5 a move aborts what the new place doesn't need, and takes over what it does", async () => {
	const { calls, asked, until, patches } = storeOn();
	void patches.open(review, a, [b, c]);
	calls[0]?.answer();
	await until(3);
	void patches.open(review, b, []);
	expect(calls[1]?.signal?.aborted).toBe(false);
	expect(calls[2]?.signal?.aborted).toBe(true);
	calls[2]?.answer();
	calls[1]?.answer();
	await vi.waitFor(() => expect(patches.state).toMatchObject(isReady(b)));
	expect(asked()).toEqual([a, b, c]);
});

test.each([new Error("Down."), new RestrictedError("Not yours.")])(
	"look-ahead: C6 one that fails says nothing, and opening its file asks again: %s",
	async (error) => {
		const { calls, asked, until, patches } = storeOn();
		void patches.open(review, a, [b]);
		calls[0]?.answer();
		await until(2);
		calls[1]?.fail(error);
		await settled();
		expect(patches.state).toMatchObject(isReady(a));
		void patches.open(review, b, []);
		await until(3);
		expect(asked()).toEqual([a, b, b]);
		calls[2]?.fail(new RestrictedError("Not yours."));
		await vi.waitFor(() => expect(patches.state).toEqual({ status: "restricted" }));
	},
);

test("look-ahead: C7 losing the review drops what was loaded ahead, and aborts the rest", async () => {
	const { calls, asked, until, lost, patches } = storeOn();
	void patches.open(review, a, [b, c]);
	calls[0]?.answer();
	await until(3);
	calls[1]?.answer();
	await settled();
	lost.value = { reviewId: review.id, message: "Gone." };
	expect(patches.state).toEqual({ status: "loading" });
	expect(calls[2]?.signal?.aborted).toBe(true);
	void patches.open(review, b, []);
	expect(patches.state).toEqual({ status: "loading" });
	expect(asked()).toEqual([a, b, c, b]);
});

test("look-ahead: only the next two files are candidates, and one that is long or not whole is skipped", async () => {
	const [file] = review.manifest.files;
	if (file === undefined) {
		throw new Error("The made-up review has no file.");
	}
	const filesAre = (...changes: Array<Partial<typeof file>>) => ({
		...review,
		manifest: {
			...review.manifest,
			files: changes.map((change, index) => ({ ...file, ...change, fileId: `file_${index}` })),
		},
	});
	const following = ["file_1", "file_2", "file_3"];
	for (const [next, expected] of [
		[{ changedLines: { added: 4000, removed: 1000 } }, ["file_0", "file_1", "file_2"]],
		[{ changedLines: { added: 4000, removed: 1001 } }, ["file_0", "file_2"]],
		[{ patch: "binary" }, ["file_0", "file_2"]],
	] as const) {
		const { calls, asked, patches } = storeOn();
		const opened = patches.open(filesAre({}, next, {}, {}), "file_0", following);
		calls[0]?.answer();
		await opened;
		expect(asked()).toEqual(expected);
	}
});

test("look-ahead: a file opened while it loads ahead is asked for once more when that fails", async () => {
	const logged = vi.spyOn(console, "error").mockImplementation(() => {});
	const { calls, asked, until, patches } = storeOn();
	void patches.open(review, a, [b]);
	calls[0]?.answer();
	await until(2);
	const opened = patches.open(review, b, [c]);
	calls[1]?.fail(new Error("Down."));
	await until(3);
	expect(patches.state).toEqual({ status: "loading" });
	expect(logged).not.toHaveBeenCalled();
	calls[2]?.fail(new Error("Still down."));
	await opened;
	expect(patches.state).toEqual({ status: "failed" });
	expect(logged).toHaveBeenCalledOnce();
	// The next file is still loaded ahead, and another try asks for the open one again.
	expect(asked()).toEqual([a, b, b, c]);
	void patches.open(review, b, [c]);
	expect(asked()).toEqual([a, b, b, c, b]);
	logged.mockRestore();
});

test("look-ahead: leaving the reader ends every request, and says nothing of it", async () => {
	const logged = vi.spyOn(console, "error").mockImplementation(() => {});
	const { calls, asked, until, patches } = storeOn();
	const opened = patches.open(review, a, [b]);
	patches.leave();
	expect(calls[0]?.signal?.aborted).toBe(true);
	calls[0]?.fail(new DOMException("Left.", "AbortError"));
	await opened;
	expect(patches.state).toEqual({ status: "loading" });
	expect(asked()).toEqual([a]);
	expect(logged).not.toHaveBeenCalled();

	void patches.open(review, a, [b]);
	calls[1]?.answer();
	await until(3);
	patches.leave();
	expect(patches.state).toEqual({ status: "loading" });
	expect(calls[2]?.signal?.aborted).toBe(true);
	logged.mockRestore();
});

test("look-ahead: a diff of another snapshot of the review never shows", async () => {
	const { calls, asked, until, patches } = storeOn();
	void patches.open(review, a, [b]);
	calls[0]?.answer();
	await until(2);
	calls[1]?.answer();
	await settled();
	const newer = { ...review, manifest: { ...review.manifest, snapshotId: "snap_newer" } };
	void patches.open(newer, b, []);
	expect(patches.state).toEqual({ status: "loading" });
	expect(asked()).toEqual([a, b, b]);
});

test("look-ahead: a next file that is held isn't asked for again, and one that is left never is", async () => {
	const { calls, asked, until, patches } = storeOn();
	void patches.open(review, a, [b, c]);
	calls[0]?.answer();
	await until(3);
	const opened = patches.open(review, b, [c]);
	calls[1]?.answer();
	await opened;
	expect(asked()).toEqual([a, b, c]);

	const left = patches.open(review, c, []);
	void patches.open(review, a, []);
	expect(calls[2]?.signal?.aborted).toBe(true);
	calls[2]?.fail(new DOMException("Left.", "AbortError"));
	await left;
	expect(asked()).toEqual([a, b, c, a]);
});

test("look-ahead: the nearest file is asked for first", async () => {
	const { calls, asked, until, patches } = storeOn();
	void patches.open(review, a, [c, b]);
	calls[0]?.answer();
	await until(3);
	expect(asked()).toEqual([a, c, b]);
});

test("look-ahead: a diff of another review with the same snapshot never shows", async () => {
	const { calls, asked, until, patches } = storeOn();
	void patches.open(review, a, [b]);
	calls[0]?.answer();
	await until(2);
	calls[1]?.answer();
	await settled();
	void patches.open({ ...review, id: "rev_other" }, b, []);
	expect(patches.state).toEqual({ status: "loading" });
	expect(asked()).toEqual([a, b, b]);
});

test("look-ahead: a file left and opened again keeps its new request when the old one ends", async () => {
	const { calls, asked, patches } = storeOn();
	void patches.open(review, a, []);
	void patches.open(review, b, []);
	void patches.open(review, a, []);
	calls[0]?.fail(new DOMException("Left.", "AbortError"));
	await settled();
	expect(asked()).toEqual([a, b, a]);
	patches.leave();
	expect(calls[2]?.signal?.aborted).toBe(true);
});
