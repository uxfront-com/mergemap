import type { FileChange, SnapshotManifest } from "@mergemap/contracts";

import { pathOf } from "./comparison";
import { readStandIn } from "./stand-ins";

/** The path a file is listed under, unless its name was withheld. */
export function knownPathOf(file: FileChange): string | undefined {
	const path = pathOf(file);
	return readStandIn(path) === undefined ? path : undefined;
}

/**
 * The file of a review's latest comparison that is the same one, by the ID of each file changed in
 * another comparison. Files are the same when both list them under one path. A file that was put
 * back or renamed since has none, and neither has one whose name is withheld on either side: its
 * stand-in counts a position, which is another file's elsewhere.
 */
export function filesInLatest(
	{ files }: Pick<SnapshotManifest, "files">,
	latest: Pick<SnapshotManifest, "files">,
): Record<string, string> {
	const byPath = new Map(latest.files.map((file) => [knownPathOf(file), file.fileId]));
	return Object.fromEntries(
		files.flatMap((file) => {
			const path = knownPathOf(file);
			const same = path === undefined ? undefined : byPath.get(path);
			return same === undefined ? [] : [[file.fileId, same]];
		}),
	);
}

/** Whether a name of a file was withheld, on either side of its change. */
const isWithheld = ({ oldPath, newPath }: FileChange): boolean =>
	[oldPath, newPath].some((path) => path !== null && readStandIn(path) !== undefined);

/** The one file that each key stands for. A key that two files share stands for none. */
function oneEach(
	files: Array<FileChange>,
	keyOf: (file: FileChange) => string | null,
): Map<string, FileChange> {
	const keyed = files.flatMap((file) => {
		const key = keyOf(file);
		return key === null ? [] : [[key, file] as const];
	});
	const once = new Map(keyed);
	for (const [key, file] of keyed) {
		if (once.get(key) !== file) {
			once.delete(key);
		}
	}
	return once;
}

/** What a file goes by that only the pull request has: its text, when the pull request added it. */
const addedBlob = ({ oldPath, newBlob }: FileChange): string | null =>
	oldPath === null ? newBlob : null;

/**
 * The same as `filesInLatest`, for a comparison the review had, and through a rename too. A file that
 * isn't listed under its path any more is the one with the same path on the base. One that the pull
 * request added has none there, so it's the one added file with the same text.
 */
export function followedFiles(
	earlier: Pick<SnapshotManifest, "files">,
	latest: Pick<SnapshotManifest, "files">,
): Record<string, string> {
	const samePath = filesInLatest(earlier, latest);
	const named = latest.files.filter((file) => !isWithheld(file));
	const byOldPath = new Map(named.map((file) => [file.oldPath, file.fileId]));
	const addedBefore = oneEach(earlier.files, addedBlob);
	const addedNow = oneEach(latest.files, addedBlob);
	return Object.fromEntries(
		earlier.files.flatMap((file) => {
			const { fileId, oldPath } = file;
			if (samePath[fileId] !== undefined) {
				return [[fileId, samePath[fileId]]];
			}
			if (isWithheld(file)) {
				return [];
			}
			const blob = addedBlob(file) ?? "";
			const added = addedBefore.get(blob) === file ? addedNow.get(blob) : undefined;
			const same =
				oldPath === null
					? added && !isWithheld(added)
						? added.fileId
						: undefined
					: byOldPath.get(oldPath);
			return same === undefined ? [] : [[fileId, same]];
		}),
	);
}
