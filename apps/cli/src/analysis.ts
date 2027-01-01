import { analyze } from "@mergemap/analyzer";
import type { Analysis, FileContent, SemanticIndex } from "@mergemap/analyzer";
import type { GitRepository, PinnedRevisions } from "@mergemap/git";
import type { DraftFile, SnapshotDraft } from "@mergemap/snapshot";

/** How many files have their text in memory at once. */
const FILES_AT_ONCE = 200;

/** A file's text, or why it has none. An unchanged one has no reason of its own. */
function contentOf(file: DraftFile, text: string | undefined): FileContent {
	if (text !== undefined) {
		return { content: "text", text };
	}
	const { patch = "inaccessible" } = file;
	return { content: patch === "complete" ? "inaccessible" : patch };
}

/**
 * Gives the content of each file in turn, reading many at a time. A process for each one would take
 * longer than the analysis.
 */
export function contentReader(
	repository: Pick<GitRepository, "texts">,
	files: Array<DraftFile>,
): (file: Pick<DraftFile, "blob">) => Promise<FileContent> {
	const texts = new Map<string, string | undefined>();
	let next = 0;
	let read = 0;
	return async ({ blob }) => {
		if (next === read) {
			const batch = files.slice(read, read + FILES_AT_ONCE);
			read += batch.length;
			texts.clear();
			await repository.texts(
				batch.map((file) => file.blob),
				(id, text) => texts.set(id, text),
			);
		}
		const file = files[next];
		next += 1;
		if (file?.blob !== blob) {
			throw new Error("The files are asked for in another order than they were given in.");
		}
		return contentOf(file, texts.get(blob));
	};
}

/**
 * Runs the engine on a draft, with any indexes of its code.
 *
 * @throws AnalyzerError when there is no complete answer.
 */
export function analyzeDraft(
	repository: Pick<GitRepository, "texts">,
	{ files }: Pick<SnapshotDraft, "files">,
	{ base, head }: Pick<PinnedRevisions, "base" | "head">,
	indexes: Array<SemanticIndex>,
	signal: AbortSignal,
): Promise<Analysis> {
	const changed = files.filter((file) => file.changed);
	const unchanged = files.filter((file) => !file.changed);
	const read = contentReader(repository, [...changed, ...unchanged]);
	return analyze({ base, head, changed, unchanged, indexes, read, signal });
}
