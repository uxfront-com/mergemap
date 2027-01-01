import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";

import { limits } from "@mergemap/analyzer";
import type { Analysis, SemanticIndex } from "@mergemap/analyzer";

import { CommandError } from "./error";

/** The producer of whatever the engine takes from an index, or says about one. */
const INDEX_PRODUCER = "scip";

/** What is added to an index's path for the file that holds the ID of its commit. */
const COMMIT_SUFFIX = ".commit";

const fullCommitId = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** Reads a file that the person who ran the command named, or says why it can't be read. */
function readNamed<T>(path: string, read: () => T): T {
	try {
		return read();
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new CommandError(`The index ${path} can't be read. ${reason}`, { cause: error });
	}
}

/** The commit saved beside an index, or `null` when there's none or it isn't a full ID. */
function savedCommit(path: string): string | null {
	const file = `${path}${COMMIT_SUFFIX}`;
	const text = readNamed(file, () =>
		statSync(file, { throwIfNoEntry: false }) === undefined ? "" : readFileSync(file, "utf8"),
	);
	const commit = text.trim().toLowerCase();
	return fullCommitId.test(commit) ? commit : null;
}

/**
 * Reads the indexes a run was given, each with the commit saved beside it.
 *
 * @throws CommandError for one that can't be read.
 */
export function readIndexFiles(paths: Array<string>): Array<SemanticIndex> {
	return paths.map((path) => {
		const content = readNamed(path, () => {
			const status = statSync(path);
			if (!status.isFile()) {
				throw new Error("It isn't a file.");
			}
			return status.size > limits.indexes ? "truncated" : readFileSync(path);
		});
		return { name: basename(path), commit: savedCommit(path), content };
	});
}

/** The engine's sentence for each index that isn't used. */
export function indexWarnings(messages: Analysis["messages"]): Array<string> {
	return messages.flatMap((it) =>
		it.type === "diagnostic" && it.producer?.id === INDEX_PRODUCER ? [it.message] : [],
	);
}
