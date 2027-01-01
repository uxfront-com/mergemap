import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { madeUpReview } from "@mergemap/api/made-up-review";
import type { FileChange, SnapshotManifest } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { temporaryFolder } from "@mergemap/git/test-support";
import { findPatterns } from "@mergemap/review";
import { expect, test, vi } from "vitest";

import { patternsIn, searchIn, searchNotices } from "./patterns";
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

	const found = await patternsIn(repository, manifest, running, unexpected, searchHere);

	expect(found?.patterns.map(({ ruleId, matches }) => [ruleId, matches.length])).toEqual([
		["replace-text", 150],
	]);
	expect(asked.map((blobs) => blobs.length)).toEqual([200, 100]);
});

test("group: C14 a search that finished says so, whether or not it found a group", async () => {
	const some = await repeated(3);
	const none = await repeated(1);

	expect(
		await patternsIn(some.repository, some.manifest, running, unexpected, searchHere),
	).toMatchObject({ search: "complete", patterns: [{ ruleId: "replace-text" }] });
	expect(await patternsIn(none.repository, none.manifest, running, unexpected, searchHere)).toEqual(
		{ search: "complete", patterns: [] },
	);
	expect(searchNotices.complete).toBeUndefined();
});

test("group: C14 a change with too much text has no group, says so, and isn't read to its end", async () => {
	const filler = "a line that stays\n".repeat(20_000);
	const { manifest, repository, asked } = await repeated(300, filler);

	const found = await patternsIn(repository, manifest, running, unexpected, searchHere);

	expect(found).toEqual({ search: "too-large", patterns: [] });
	expect(searchNotices["too-large"]).toBe("This change is too large to look for repeated edits.");
	expect(asked).toHaveLength(1);
});

test("group: C14 a repository that can't be read gives no group, says so, and is reported", async () => {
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

	expect(found).toEqual({ search: "failed", patterns: [] });
	expect(searchNotices.failed).toBe("Repeated edits couldn't be looked for.");
	expect(reported).toEqual([failure]);
});

test("group: C14 a search that takes more than 5 seconds gives no group, and says so", async () => {
	const { manifest, repository } = await repeated(3);
	const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort());

	const found = await patternsIn(repository, manifest, running, unexpected, searchLate);

	expect(timeout).toHaveBeenCalledWith(5000);
	timeout.mockRestore();
	expect(found).toEqual({ search: "out-of-time", patterns: [] });
	expect(searchNotices["out-of-time"]).toBe(
		"Looking for repeated edits took too long, so none are listed.",
	);
});

test.each([
	["ends with no answer", "", "ended with no answer"],
	["ends itself", "process.exit(0);", "ended with no answer"],
	["throws", 'throw new Error("It broke.");', "It broke."],
])("group: C17 a search thread that %s fails the search, and is reported", async (_, code, why) => {
	const { manifest, repository } = await repeated(3);
	const file = join(temporaryFolder(), "search.mjs");
	writeFileSync(file, code);
	const reported: Array<unknown> = [];
	const report = (error: unknown) => reported.push(error);

	const found = await patternsIn(repository, manifest, running, report, searchIn(file));

	expect(found).toEqual({ search: "failed", patterns: [] });
	expect(reported).toEqual([expect.objectContaining({ message: expect.stringContaining(why) })]);
});

test("group: C17 a search thread that ends right after its answer still gives it", async () => {
	const { manifest, repository } = await repeated(3);
	const file = join(temporaryFolder(), "search.mjs");
	writeFileSync(
		file,
		'import { parentPort } from "node:worker_threads";\nparentPort.postMessage([]);\nprocess.exit(0);\n',
	);

	const found = await patternsIn(repository, manifest, running, unexpected, searchIn(file));

	expect(found).toEqual({ search: "complete", patterns: [] });
});

test("group: C17 an answer that arrives together with the end of its thread still counts", async () => {
	const { manifest } = await repeated(3);
	const file = join(temporaryFolder(), "search.mjs");
	writeFileSync(
		file,
		'import { parentPort } from "node:worker_threads";\nparentPort.postMessage([]);\n',
	);
	const { comparison, files } = manifest;
	const search = { comparison, files, texts: new Map<string, string>() };
	for (let time = 0; time < 5; time += 1) {
		const searched = searchIn(file)(search, running);
		// A busy machine: the thread has answered and ended before this one looks.
		Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
		expect(await searched).toEqual([]);
	}
});

test("a search that is stopped ends at once, and gives nothing", async () => {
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
	expect(await stopped).toBeUndefined();
	expect(isToldToEnd).toBe(true);

	// Stopped before it began, it reads nothing.
	asked.length = 0;
	const before = patternsIn(repository, manifest, controller.signal, unexpected, searchHere);
	expect(await before).toBeUndefined();
	expect(asked).toEqual([]);
});
