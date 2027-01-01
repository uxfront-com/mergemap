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
