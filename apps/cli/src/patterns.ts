import type { Pattern, SnapshotManifest } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { findPatterns } from "@mergemap/review";

/** How many files have their two texts read in one go. */
const FILES_AT_ONCE = 100;

/**
 * The most text that is searched, in characters. Finding the groups takes every text at once, so
 * this bounds both the memory and the seconds it adds before the review opens.
 */
const MAX_CHARACTERS = 64_000_000;

/** The groups of files with the same edit, and what the reviewer has to know when none was looked for. */
export interface FoundPatterns {
	patterns: Array<Pattern>;
	notice?: string;
}

/**
 * Finds the edits that repeat across a comparison's files, from the repository's texts. It never
 * stops a review from opening: a failure gives no group, and a notice that says so.
 *
 * @param report Takes an unexpected error.
 */
export async function patternsIn(
	repository: Pick<GitRepository, "texts">,
	{ comparison, files }: Pick<SnapshotManifest, "comparison" | "files">,
	report: (error: unknown) => void,
): Promise<FoundPatterns> {
	try {
		const texts = new Map<string, string>();
		const complete = files.filter(({ patch }) => patch === "complete");
		let characters = 0;
		for (let start = 0; start < complete.length; start += FILES_AT_ONCE) {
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
				return {
					patterns: [],
					notice: "This change is too large to look for repeated edits.",
				};
			}
		}
		const sources = { text: async (blob: string) => texts.get(blob) };
		return { patterns: await findPatterns(comparison, files, sources) };
	} catch (error) {
		report(error);
		return { patterns: [], notice: "Repeated edits couldn't be looked for." };
	}
}
