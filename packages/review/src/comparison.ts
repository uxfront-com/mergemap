import type { Comparison, FileChange } from "@mergemap/contracts";

import { byCodePoint } from "./order";
import type { ChangedPath, ChangeProvider } from "./ports";

/** The file inventory of a comparison: every changed file, and how many of each kind. */
export interface Inventory {
	files: Array<FileChange>;
	totals: {
		files: number;
		byStatus: Record<FileChange["status"], number>;
		byPatch: Record<FileChange["patch"], number>;
	};
}

/** A changed file that can't be what it says it is. A bad entry is reported, never dropped. */
export class ReviewInputError extends Error {
	override readonly name = "ReviewInputError";

	/** @param path The changed path the entry names. */
	constructor(
		readonly path: string,
		problem: string,
	) {
		super(`The change to ${path || "a file with no path"} ${problem}.`);
	}
}

/** The path a changed file is listed under: its new one, or its old one once it is removed. */
export function pathOf(file: Pick<FileChange, "oldPath" | "newPath">): string {
	return file.newPath ?? file.oldPath ?? "";
}

type Side = "old" | "new";

/** Whether a side of an entry is all there, with its path, blob and mode. Nothing when it's mixed. */
function has(entry: ChangedPath, side: Side): boolean | undefined {
	const values = [entry[`${side}Path`], entry[`${side}Blob`], entry[`${side}Mode`]];
	if (values.every((value) => value === null)) {
		return false;
	}
	return values.every((value) => value !== null) ? true : undefined;
}

/** The sides each status has. A renamed file differs from a modified one by its paths. */
const sides: Record<FileChange["status"], { old: boolean; new: boolean }> = {
	added: { old: false, new: true },
	removed: { old: true, new: false },
	modified: { old: true, new: true },
	renamed: { old: true, new: true },
};

function checkSides(entry: ChangedPath): void {
	const expected = sides[entry.status];
	const samePath = entry.oldPath === entry.newPath;
	if (
		has(entry, "old") !== expected.old ||
		has(entry, "new") !== expected.new ||
		(entry.status === "modified" && !samePath) ||
		(entry.status === "renamed" && samePath)
	) {
		throw new ReviewInputError(pathOf(entry), `is ${entry.status}, and its sides say otherwise`);
	}
}

function checkDistinct(entries: Array<ChangedPath>, side: Side): void {
	const seen = new Set<string>();
	for (const entry of entries) {
		const path = entry[`${side}Path`];
		if (path === null) {
			continue;
		}
		if (seen.has(path)) {
			throw new ReviewInputError(path, `is listed twice on the ${side} side`);
		}
		seen.add(path);
	}
}

const count = <K extends string>(keys: Array<K>, values: Array<K>): Record<K, number> => {
	const totals = Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>;
	for (const value of values) {
		totals[value] += 1;
	}
	return totals;
};

/**
 * Builds the file inventory of a comparison: one file for each changed path the provider
 * returns, sorted by path, so no changed path is ever missing from a review.
 *
 * @throws ReviewInputError when an entry's sides contradict its status, when two entries share a
 * path on one side, or when two share a file ID.
 */
export async function compareRevisions(
	comparison: Pick<Comparison, "base" | "head">,
	provider: ChangeProvider,
): Promise<Inventory> {
	const entries = await provider.changes(comparison);
	entries.forEach(checkSides);
	checkDistinct(entries, "old");
	checkDistinct(entries, "new");

	const files = await Promise.all(
		entries.map(async (entry): Promise<FileChange> => {
			const identity =
				entry.newPath === null
					? await provider.identify(comparison.base, pathOf(entry))
					: await provider.identify(comparison.head, entry.newPath);
			return { ...entry, fileId: identity.fileId, ownerIds: identity.ownerIds };
		}),
	);
	const ids = new Set<string>();
	for (const file of files) {
		if (ids.has(file.fileId)) {
			throw new ReviewInputError(pathOf(file), `shares the file ID ${file.fileId} with another`);
		}
		ids.add(file.fileId);
	}
	files.sort((a, b) => byCodePoint(pathOf(a), pathOf(b)));

	return {
		files,
		totals: {
			files: files.length,
			byStatus: count(
				["added", "removed", "modified", "renamed"],
				files.map((file) => file.status),
			),
			byPatch: count(
				["complete", "truncated", "binary", "inaccessible"],
				files.map((file) => file.patch),
			),
		},
	};
}
