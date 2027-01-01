import type { FileChange } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { changedLinesOf, filePatch } from "@mergemap/review";

import { SnapshotError } from "./error";

/** The changed files with their line totals, and the text to save for each patch that is there. */
export interface Patches {
	files: Array<FileChange>;
	texts: Array<{ fileId: string; text: string }>;
}

/** How many files have their two texts in memory at once. */
const FILES_AT_ONCE = 100;

/**
 * Computes the patch of each complete file. A truncated, binary or inaccessible one gets none, and
 * its `patch` says why. A file with more lines than `filePatch` reads becomes a truncated one, so the
 * manifest and the diff say the same. The text of a patch is the JSON of the contract's `FilePatch`.
 *
 * @throws SnapshotError `missing-text` when a complete file's text can't be read any more, so no
 * snapshot promises a patch it doesn't have.
 */
export async function assemblePatches(
	repository: Pick<GitRepository, "texts">,
	comparisonId: string,
	changes: Array<FileChange>,
): Promise<Patches> {
	const patches: Patches = { files: [], texts: [] };
	for (let start = 0; start < changes.length; start += FILES_AT_ONCE) {
		const batch = changes.slice(start, start + FILES_AT_ONCE);
		const texts = new Map<string, string | undefined>();
		await repository.texts(
			batch.flatMap(({ patch, oldBlob, newBlob }) =>
				patch === "complete" ? [oldBlob, newBlob].filter((blob) => blob !== null) : [],
			),
			(blob, text) => texts.set(blob, text),
		);
		for (const file of batch) {
			if (file.patch !== "complete") {
				patches.files.push(file);
				continue;
			}
			const patch = await filePatch(file, comparisonId, { text: async (blob) => texts.get(blob) });
			if (patch.content.kind === "unavailable" && patch.content.reason === "truncated") {
				patches.files.push({ ...file, patch: "truncated", coverage: "partial" });
				continue;
			}
			const changedLines = changedLinesOf(patch);
			if (changedLines === undefined) {
				throw new SnapshotError(
					"missing-text",
					`The text of ${file.newPath ?? file.oldPath} can't be read any more, so its patch can't be made.`,
				);
			}
			patches.files.push({ ...file, changedLines });
			patches.texts.push({ fileId: file.fileId, text: JSON.stringify(patch) });
		}
	}
	return patches;
}
