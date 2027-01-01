import { once } from "node:events";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import type { Pattern, PatternSearch, SnapshotManifest } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import type { SavedGroups } from "@mergemap/sqlite";

/** How many files have their two texts read in one go. */
const FILES_AT_ONCE = 100;

/** The most text that is searched, in characters, since the search takes every text at once. */
const MAX_CHARACTERS = 64_000_000;

/**
 * How long the search may take before the review opens without it. The author of a change can write
 * text that is slow to search, so a limit on its size alone isn't enough.
 */
const SEARCH_LIMIT_MS = 5000;

/** Where the build puts the search, beside the command. */
const workerFile = join(import.meta.dirname, "patterns-worker.mjs");

/** What a search works on. */
export interface Search extends Pick<SnapshotManifest, "comparison" | "files"> {
	/** The text of each blob that has one. */
	texts: Map<string, string>;
}

/** Finds the patterns, and ends with the signal. */
export type Searcher = (search: Search, signal: AbortSignal) => Promise<Array<Pattern>>;

/**
 * Searches on a thread of its own, so neither the time limit nor Ctrl+C has to wait for it.
 *
 * @param file What the thread runs.
 */
export const searchIn =
	(file: string): Searcher =>
	async (search, signal) => {
		const worker = new Worker(file, { workerData: search });
		// Nothing else tells of a thread that ends by itself. An answer it gave before can arrive in the
		// same turn, and `once` takes a moment longer to give it, so the end waits for the next turn.
		const ended = new Promise<never>((_, reject) => {
			worker.once("exit", () =>
				setImmediate(() =>
					reject(new Error("The search for repeated edits ended with no answer.")),
				),
			);
		});
		try {
			// An error of the worker rejects this, and so does the signal.
			const answered: Promise<Array<Array<Pattern>>> = once(worker, "message", { signal });
			const [patterns = []] = await Promise.race([answered, ended]);
			return patterns;
		} finally {
			await worker.terminate();
		}
	};

/** What the reviewer has to know when no group is listed, by how the search ended. */
export const searchNotices: Record<PatternSearch, string | undefined> = {
	complete: undefined,
	"too-large": "This change is too large to look for repeated edits.",
	"out-of-time": "Looking for repeated edits took too long, so none are listed.",
	failed: "Repeated edits couldn't be looked for.",
};

/**
 * A saved manifest as it's served and sent, which says how the search for its groups ended. The saved
 * one and its ID stay as they are, and one from before its groups were saved doesn't say.
 */
export const withSearch = (
	manifest: SnapshotManifest,
	patternSearch: PatternSearch | undefined,
): SnapshotManifest => (patternSearch === undefined ? manifest : { ...manifest, patternSearch });

/** The text of every complete file's two sides, or nothing when it's too much to search. */
async function textsOf(
	repository: Pick<GitRepository, "texts">,
	files: Search["files"],
	signal: AbortSignal,
): Promise<Search["texts"] | undefined> {
	const texts: Search["texts"] = new Map();
	const complete = files.filter(({ patch }) => patch === "complete");
	let characters = 0;
	for (let start = 0; start < complete.length; start += FILES_AT_ONCE) {
		signal.throwIfAborted();
		const blobs = complete
			.slice(start, start + FILES_AT_ONCE)
			.flatMap(({ oldBlob, newBlob }) => [oldBlob, newBlob])
			.filter((blob) => blob !== null);
		await repository.texts(blobs, (blob, text) => {
			if (text !== undefined && characters <= MAX_CHARACTERS) {
				characters += text.length;
				texts.set(blob, text);
			}
		});
		if (characters > MAX_CHARACTERS) {
			return undefined;
		}
	}
	return texts;
}

/**
 * Finds the edits that repeat across a comparison's files, from the repository's texts. It never
 * stops a review from opening: a failure, or a search past its time, gives no group and says so.
 *
 * @param signal Ends the search, which then gives nothing.
 * @param report Takes an unexpected error.
 * @param search Looks through the texts. By default, on a thread that only the built command has.
 */
export async function patternsIn(
	repository: Pick<GitRepository, "texts">,
	{ comparison, files }: Pick<SnapshotManifest, "comparison" | "files">,
	signal: AbortSignal,
	report: (error: unknown) => void,
	search: Searcher = searchIn(workerFile),
): Promise<SavedGroups | undefined> {
	let late: AbortSignal | undefined;
	try {
		const texts = await textsOf(repository, files, signal);
		if (texts === undefined) {
			return { search: "too-large", patterns: [] };
		}
		late = AbortSignal.timeout(SEARCH_LIMIT_MS);
		const found = await search({ comparison, files, texts }, AbortSignal.any([signal, late]));
		return { search: "complete", patterns: found };
	} catch (error) {
		if (signal.aborted) {
			return undefined;
		}
		if (late?.aborted) {
			return { search: "out-of-time", patterns: [] };
		}
		report(error);
		return { search: "failed", patterns: [] };
	}
}
