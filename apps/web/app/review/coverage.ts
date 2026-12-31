import type { SnapshotManifest } from "@mergemap/contracts";

type Covered = Pick<SnapshotManifest, "coverage">;

const words = { partial: "Partly analyzed.", unavailable: "Not analyzed." } as const;

/**
 * What to say of each file that wasn't analyzed whole, by its ID: the file has a coverage record of
 * its own, whose `semantics` isn't `available`. A file with no record of its own is in none.
 */
export const unanalyzed = ({ coverage }: Covered): Map<string, string> =>
	new Map(
		coverage.flatMap(({ scope, capabilities: { semantics } }) =>
			scope.kind === "file" && semantics.status !== "available"
				? [[scope.fileId, `${words[semantics.status]} ${semantics.reason}`] as const]
				: [],
		),
	);

/**
 * What to say under the dependencies of a place, or nothing when its list says it all. A place
 * with no file the review knows says nothing of its own, so there any file counts. A review holds
 * only the links its change touches, so the list of an unchanged file is never whole.
 *
 * @param fileIds The files in the place.
 * @param shown How many connections the place shows.
 */
export function dependenciesNote(
	manifest: Covered & Pick<SnapshotManifest, "files">,
	fileIds: ReadonlySet<string>,
	shown: number,
): string | undefined {
	const missing = unanalyzed(manifest);
	const isMissing =
		fileIds.size === 0 ? missing.size > 0 : [...fileIds].some((fileId) => missing.has(fileId));
	if (isMissing) {
		return shown === 0
			? "Dependencies weren't analyzed."
			: "Some files weren't analyzed, so there may be more dependencies.";
	}
	if (shown > 0) {
		const changed = new Set(manifest.files.map(({ fileId }) => fileId));
		return [...fileIds].every((fileId) => changed.has(fileId))
			? undefined
			: "Only the dependencies this change touches are listed.";
	}
	// A file that wasn't analyzed may use this place, wherever it is.
	return missing.size > 0
		? "No dependencies that this change touches were found in the files that were analyzed."
		: "No dependencies that this change touches";
}

/**
 * What to say of the connections the map doesn't draw, or nothing when their list says it all.
 *
 * @param undrawn How many the list has.
 */
export function undrawnNote(manifest: Covered, undrawn: number): string | undefined {
	if (unanalyzed(manifest).size > 0) {
		return undrawn === 0
			? "Dependencies weren't analyzed, so there may be connections the map doesn't show."
			: "Some files weren't analyzed, so there may be more connections.";
	}
	return undrawn === 0 ? "Every connection this change touches is on the map." : undefined;
}

/** What to say when the systems and subsystems come from the folders, or nothing otherwise. */
export function guessedOwners({
	ownership,
}: Pick<SnapshotManifest, "ownership">): string | undefined {
	if (ownership?.head.source !== "directories") {
		return undefined;
	}
	const guess =
		"The systems and subsystems are a guess from the folders, since this revision has no usable codespace.json.";
	return [guess, ownership.head.problem].filter(Boolean).join(" ");
}
