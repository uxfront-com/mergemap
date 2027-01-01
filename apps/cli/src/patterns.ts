import { once } from "node:events";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

import type { Pattern, SnapshotManifest } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";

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

/** Searches on a thread of its own, so neither the time limit nor Ctrl+C has to wait for it. */
export const searchApart: Searcher = async (search, signal) => {
	const worker = new Worker(workerFile, { workerData: search });
	try {
		// An error of the worker rejects this, and so does the signal.
		const [patterns]: Array<Array<Pattern>> = await once(worker, "message", { signal });
		return patterns ?? [];
	} finally {
		await worker.terminate();
	}
};

/** The groups of files with the same edit, and what the reviewer has to know when there are none. */
export interface FoundPatterns {
	patterns: Array<Pattern>;
	notice?: string;
}

const tooLarge: FoundPatterns = {
	patterns: [],
	notice: "This change is too large to look for repeated edits.",
};
const tooSlow: FoundPatterns = {
	patterns: [],
	notice: "Looking for repeated edits took too long, so none are listed.",
};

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
 * stops a review from opening: a failure, or a search past its time, gives no group and a notice
 * that says so.
 *
 * @param signal Ends the search, with no group and no notice.
 * @param report Takes an unexpected error.
 * @param search Looks through the texts. By default, on a thread that only the built command has.
 */
export async function patternsIn(
	repository: Pick<GitRepository, "texts">,
	{ comparison, files }: Pick<SnapshotManifest, "comparison" | "files">,
	signal: AbortSignal,
	report: (error: unknown) => void,
	search: Searcher = searchApart,
): Promise<FoundPatterns> {
	let late: AbortSignal | undefined;
	try {
		const texts = await textsOf(repository, files, signal);
		if (texts === undefined) {
			return tooLarge;
		}
		late = AbortSignal.timeout(SEARCH_LIMIT_MS);
		const found = await search({ comparison, files, texts }, AbortSignal.any([signal, late]));
		return { patterns: found };
	} catch (error) {
		if (signal.aborted) {
			return { patterns: [] };
		}
		if (late?.aborted) {
			return tooSlow;
		}
		report(error);
		return { patterns: [], notice: "Repeated edits couldn't be looked for." };
	}
}
