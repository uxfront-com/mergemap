import { rmSync } from "node:fs";
import { join } from "node:path";

import type { SnapshotManifest } from "@mergemap/contracts";
import type { LocalReview, Withheld } from "@mergemap/sync";

import { writeOwnerOnly } from "./owner-only";
import { fieldWords, withheldWords } from "./share-words";

const folderIn = (directory: string): string => join(directory, "withheld");

/** Every control character, a line end too, since each item is one line. */
const controls = /\p{Cc}/gu;

const pathsOf = ({ files, unchangedFiles }: SnapshotManifest): Map<string, string> =>
	new Map([
		...files.map(({ fileId, newPath, oldPath }) => [fileId, newPath ?? oldPath ?? fileId] as const),
		...unchangedFiles.map(({ fileId, path }) => [fileId, path] as const),
	]);

/** The file that an item's place in the review names, where it names one. */
function fileOf(
	id: string,
	{ manifest, behaviorChanges, evidence }: LocalReview,
): string | undefined {
	const [, kind, position] = /^(edge|behavior|finding)_(\d+)$/.exec(id) ?? [];
	if (kind === undefined) {
		return id;
	}
	const index = Number(position) - 1;
	if (kind === "edge") {
		return manifest.edges[index]?.sourceFileId;
	}
	if (kind === "finding") {
		return evidence[index]?.anchors[0]?.fileId;
	}
	const entity = behaviorChanges[index]?.entity;
	return entity?.kind === "file" ? entity.id : undefined;
}

/**
 * One line for each item that is withheld: the field, its place, its file's path and the reason. It
 * never quotes a name, a reference or a description, since that is what is withheld.
 */
export function withheldLines(items: Array<Withheld>, review: LocalReview): Array<string> {
	const paths = pathsOf(review.manifest);
	return items.map(({ field, id, reason }) => {
		const path = paths.get(fileOf(id, review) ?? "");
		// A file goes by its path, since its ID says nothing to a person.
		const place = path === undefined ? id : paths.has(id) ? path : `${id} in ${path}`;
		return `${fieldWords(field)}, ${place}: ${withheldWords[reason]}`.replaceAll(controls, "�");
	});
}

/**
 * Saves the list of a review for its owner alone, in the place of the last run's.
 *
 * @returns Its path.
 */
export function writeWithheld(directory: string, reviewId: string, lines: Array<string>): string {
	const path = join(folderIn(directory), `${reviewId}.txt`);
	writeOwnerOnly(path, lines.map((line) => `${line}\n`).join(""));
	return path;
}

export const removeWithheld = (directory: string): void =>
	rmSync(folderIn(directory), { recursive: true, force: true });
