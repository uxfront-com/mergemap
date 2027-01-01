import { madeUpReview } from "@mergemap/api/made-up-review";
import type { FileChange, SnapshotManifest } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { findPatterns } from "@mergemap/review";
import { expect, test, vi } from "vitest";

import { patternsIn } from "./patterns";
import type { Searcher } from "./patterns";

/** A comparison whose files all have one edit, and a repository with their texts. */
async function repeated(count: number, filler = "") {
	const { manifest } = await madeUpReview();
	const [file] = manifest.files;
	const texts = new Map<string, string>();
	const files = Array.from({ length: count }, (_, index): FileChange => {
		const [oldBlob, newBlob] = [`old_${index}`, `new_${index}`];
		texts.set(oldBlob, `use(oldClock);\n${filler}`);
		texts.set(newBlob, `use(newClock);\n${filler}`);
		const path = `src/${index}.ts`;
		const sides = { oldPath: path, newPath: path, oldBlob, newBlob };
		return { ...(file as FileChange), ...sides, fileId: `file_${index}` };
	});
	/** The blobs of each call. */
	const asked: Array<Array<string>> = [];
	const repository: Pick<GitRepository, "texts"> = {
		async texts(blobs, receive) {
			asked.push(blobs);
			for (const blob of blobs) {
				receive(blob, texts.get(blob));
			}
		},
	};
	return { manifest: { ...manifest, files } satisfies SnapshotManifest, repository, asked };
}

const unexpected = (error: unknown) => {
	throw error;
};
const running = new AbortController().signal;
/** The search on this thread. Its own is a file of the build, which `tests/cli.test.ts` runs. */
const searchHere: Searcher = ({ comparison, files, texts }) =>
	findPatterns(comparison, files, { text: async (blob) => texts.get(blob) });
/** A search that found nothing by the time its signal ended it. */
const searchLate: Searcher = async (_, signal) => {
	signal.throwIfAborted();
	return [];
};

test("the files with the same edit are one group, read many at a time", async () => {
	const { manifest, repository, asked } = await repeated(150);

	const { patterns, notice } = await patternsIn(
		repository,
		manifest,
		running,
		unexpected,
		searchHere,
	);

	expect(patterns.map(({ ruleId, matches }) => [ruleId, matches.length])).toEqual([
		["replace-text", 150],
	]);
	expect(notice).toBeUndefined();
	expect(asked.map((blobs) => blobs.length)).toEqual([200, 100]);
});

test("a change with too much text has no group, says so, and isn't read to its end", async () => {
	const filler = "a line that stays\n".repeat(20_000);
	const { manifest, repository, asked } = await repeated(300, filler);

	const found = await patternsIn(repository, manifest, running, unexpected, searchHere);

	expect(found).toEqual({
		patterns: [],
		notice: "This change is too large to look for repeated edits.",
	});
	expect(asked).toHaveLength(1);
});

test("a repository that can't be read gives no group, says so, and is reported", async () => {
	const { manifest } = await repeated(3);
	const failure = new Error("The texts can't be read.");
	const reported: Array<unknown> = [];
	const repository = {
		texts: async () => {
			throw failure;
		},
	};

	const report = (error: unknown) => reported.push(error);
	const found = await patternsIn(repository, manifest, running, report, searchHere);

	expect(found).toEqual({ patterns: [], notice: "Repeated edits couldn't be looked for." });
	expect(reported).toEqual([failure]);
});

test("a search that takes more than 5 seconds gives no group, and says so", async () => {
	const { manifest, repository } = await repeated(3);
	const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());

	const found = await patternsIn(repository, manifest, running, unexpected, searchLate);

	expect(timeout).toHaveBeenCalledWith(5000);
	timeout.mockRestore();
	expect(found).toEqual({
		patterns: [],
		notice: "Looking for repeated edits took too long, so none are listed.",
	});
});

test("a search that is stopped ends at once, with no group and nothing to say", async () => {
	const { manifest, repository, asked } = await repeated(3);
	const controller = new AbortController();
	let isToldToEnd = false;
	const stopped = patternsIn(
		repository,
		manifest,
		controller.signal,
		unexpected,
		(search, signal) => {
			controller.abort();
			isToldToEnd = signal.aborted;
			return searchLate(search, signal);
		},
	);
	expect(await stopped).toEqual({ patterns: [] });
	expect(isToldToEnd).toBe(true);

	// Stopped before it began, it reads nothing.
	asked.length = 0;
	const before = patternsIn(repository, manifest, controller.signal, unexpected, searchHere);
	expect(await before).toEqual({ patterns: [] });
	expect(asked).toEqual([]);
});
