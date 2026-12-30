import type { FilePatch, SnapshotManifest } from "../packages/contracts/src/index";

/** One commit of a review: its own manifest, and the patch of each file it changes. */
export interface CommitChange {
	manifest: SnapshotManifest;
	patches: Array<FilePatch>;
}

/** The lines a patch lists more than once on one side, like `new-12`. */
function repeatedLines({ content }: FilePatch): Array<string> {
	const seen = new Set<string>();
	const repeated: Array<string> = [];
	for (const { oldStart, newStart, lines } of content.kind === "hunks" ? content.hunks : []) {
		const next = { old: oldStart, new: newStart };
		for (const { kind } of lines) {
			for (const side of ["old", "new"] as const) {
				if (kind === (side === "old" ? "added" : "removed")) {
					continue;
				}
				const name = `${side}-${next[side]}`;
				next[side] += 1;
				if (seen.has(name)) {
					repeated.push(name);
				}
				seen.add(name);
			}
		}
	}
	return repeated;
}

/**
 * What keeps a review's commits from adding up to its whole change: a commit that doesn't start
 * where the one before it ended, a path with another ID, a changed file no commit has, or a line
 * listed twice.
 */
export function commitProblems(
	whole: SnapshotManifest,
	commits: Array<CommitChange>,
): Array<string> {
	const details: Array<string> = [];
	const ids = new Map<string, string>();
	for (const { fileId, oldPath, newPath } of whole.files) {
		for (const path of [oldPath, newPath]) {
			if (path !== null) {
				ids.set(path, fileId);
			}
		}
	}
	for (const { fileId, path } of whole.unchangedFiles) {
		ids.set(path, fileId);
	}
	const blobs = new Map(whole.files.map(({ fileId, oldBlob }) => [fileId, oldBlob]));
	let revision = whole.comparison.base;
	for (const { manifest, patches } of commits) {
		const { id, base, head } = manifest.comparison;
		if (base !== revision) {
			details.push(`${id} starts at ${base}, and the commit before it ended at ${revision}`);
		}
		revision = head;
		for (const { fileId, oldPath, newPath, oldBlob, newBlob } of manifest.files) {
			for (const path of [oldPath, newPath]) {
				if (path !== null && ids.get(path) !== fileId) {
					details.push(`${id} gives ${path} the ID ${fileId}, and the review ${ids.get(path)}`);
				}
			}
			if (blobs.get(fileId) !== oldBlob) {
				details.push(`${id} starts ${fileId} at another blob than the commit before it left`);
			}
			blobs.set(fileId, newBlob);
		}
		for (const { fileId, path, blob } of manifest.unchangedFiles) {
			if (ids.get(path) !== fileId) {
				details.push(`${id} gives ${path} the ID ${fileId}, and the review ${ids.get(path)}`);
			}
			if (blobs.has(fileId) && blobs.get(fileId) !== blob) {
				details.push(`${id} uses ${fileId} at another blob than the commit before it left`);
			}
		}
		for (const patch of patches) {
			for (const line of repeatedLines(patch)) {
				details.push(`${id} lists ${patch.fileId}:${line} twice`);
			}
		}
	}
	if (commits.length > 0) {
		if (revision !== whole.comparison.head) {
			details.push(`the last commit ends at ${revision}, and the head is ${whole.comparison.head}`);
		}
		for (const { fileId, newBlob } of whole.files) {
			if (blobs.get(fileId) !== newBlob) {
				details.push(`the commits leave ${fileId} at another blob than the head has`);
			}
		}
	}
	return details;
}
