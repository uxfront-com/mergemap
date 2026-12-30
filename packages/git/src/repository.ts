import type { ChangeProvider, SourceProvider } from "@mergemap/review";

import { readText } from "./blobs";
import { listChanges } from "./changes";
import { openGit } from "./process";
import type { Git } from "./process";
import { checkObjectId, objectIdPattern, pinComparison, resolveRevision } from "./revisions";
import type { AmbiguousComparison, ComparisonRequest, PinnedComparison } from "./revisions";

/**
 * A local repository, read through the installed Git. It writes nothing, fetches nothing and runs
 * nothing the repository supplies. Each method works when taken off the object.
 */
export interface GitRepository extends Pick<ChangeProvider, "changes">, SourceProvider {
	/** The commit ID a revision names. */
	resolve(revision: string): Promise<string>;
	/** Pins the revisions to commits. With `base`, that commit is the base, unchanged. */
	compare(request: ComparisonRequest): Promise<PinnedComparison | AmbiguousComparison>;
	/** The blob of a file at a path of a commit, or nothing when the path has no file there. */
	blobAt(revision: string, path: string): Promise<string | undefined>;
}

/** Whether a tree could hold the path. Git refuses the others, or reads them from a folder. */
const isTreePath = (path: string): boolean =>
	!path.includes("\0") && !path.split("/").some((name) => ["", ".", ".."].includes(name));

async function findBlob(git: Git, commit: string, path: string): Promise<string | undefined> {
	checkObjectId(commit);
	if (!isTreePath(path)) {
		return undefined;
	}
	const output = await git.read(["ls-tree", "-z", "--full-tree", commit, "--", path]);
	// One entry at most: `<mode> <type> <ID>`, a tab, the path and a NUL byte.
	const [, blob, found] = /^100\d{3} blob (\S+)\t([^\0]*)\0$/.exec(output.toString()) ?? [];
	return found === path ? blob : undefined;
}

/**
 * Opens the repository a folder is in.
 *
 * @throws GitError `git-missing`, `git-too-old` or `not-a-repository`.
 *
 * @example
 * const repository = await openRepository(".");
 * const comparison = await repository.compare({ target: "origin/main", head: "HEAD" });
 */
export async function openRepository(directory: string): Promise<GitRepository> {
	const git = await openGit(directory);
	return {
		resolve: (revision) => resolveRevision(git, revision),
		compare: (request) => pinComparison(git, request),
		changes: (comparison) => listChanges(git, comparison),
		text: async (blob) => (objectIdPattern.test(blob) ? readText(git, blob) : undefined),
		blobAt: (revision, path) => findBlob(git, revision, path),
	};
}
