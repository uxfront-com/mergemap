import type { ChangeProvider, SourceProvider } from "@mergemap/review";

import { readTexts } from "./blobs";
import { listChanges } from "./changes";
import { openGit } from "./process";
import type { Git } from "./process";
import {
	findCommonFolder,
	findDefaultBranch,
	findRefName,
	findRemoteAddress,
	isOnRemote,
	listRemotes,
} from "./references";
import {
	checkObjectId,
	findCommitTime,
	objectIdPattern,
	pinComparison,
	resolveRevision,
} from "./revisions";
import type { AmbiguousComparison, ComparisonRequest, PinnedComparison } from "./revisions";
import { listFiles } from "./tree";
import type { ListedFile } from "./tree";

/**
 * A local repository, read through the installed Git. It writes nothing, fetches nothing and runs
 * nothing the repository supplies. Each method works when taken off the object.
 */
export interface GitRepository extends Pick<ChangeProvider, "changes">, SourceProvider {
	/** The commit ID a revision names. */
	resolve(revision: string): Promise<string>;
	/**
	 * The full name of the ref a revision is, like `refs/heads/main`, or nothing for a commit that
	 * goes by no name. `HEAD` gives the branch that is checked out.
	 */
	refName(revision: string): Promise<string | undefined>;
	/** The names of the remotes. */
	remotes(): Promise<Array<string>>;
	/**
	 * The full name of the remote-tracking branch of a remote's default branch. Where Git has no
	 * record of it, that is `main` or `master` if exactly one is there, and nothing otherwise.
	 */
	defaultBranch(remote: string): Promise<string | undefined>;
	/** A remote's address, as the repository's own configuration has it, or nothing. */
	remoteAddress(remote: string): Promise<string | undefined>;
	/** The real path of the Git folder that every worktree of the repository shares. */
	commonFolder(): Promise<string>;
	/** Whether a remote-tracking branch contains a commit, as of the last fetch or push. */
	isPushed(commit: string): Promise<boolean>;
	/** When a commit was committed, in UTC as RFC 3339 writes it. */
	committedAt(commit: string): Promise<string>;
	/** Pins the revisions to commits. With `base`, that commit is the base, unchanged. */
	compare(request: ComparisonRequest): Promise<PinnedComparison | AmbiguousComparison>;
	/** The blob of a file at a path of a commit, or nothing when the path has no file there. */
	blobAt(revision: string, path: string): Promise<string | undefined>;
	/**
	 * Every file of a commit, with its mode. A submodule is one entry, whose `blob` names a commit
	 * of another repository. A path that isn't valid UTF-8 is left out: `changes` refuses it when
	 * it changed.
	 */
	filesAt(revision: string): Promise<Array<ListedFile>>;
	/**
	 * Reads many blobs in one go. It hands over what `text` gives for each, once for each ID, and
	 * keeps none of them.
	 */
	texts(
		blobs: Array<string>,
		receive: (blob: string, text: string | undefined) => void,
	): Promise<void>;
}

/** Whether a value is an ID. Git would read anything else as a name. */
const isId = (blob: string): boolean => objectIdPattern.test(blob);

/** Whether a tree could hold the path. Git refuses the others, or reads them from a folder. */
export const isTreePath = (path: string): boolean =>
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
	const readAll: GitRepository["texts"] = async (blobs, receive) => {
		await readTexts(git, blobs.filter(isId), receive);
		for (const blob of new Set(blobs.filter((it) => !isId(it)))) {
			receive(blob, undefined);
		}
	};
	return {
		resolve: (revision) => resolveRevision(git, revision),
		refName: (revision) => findRefName(git, revision),
		remotes: () => listRemotes(git),
		defaultBranch: (remote) => findDefaultBranch(git, remote),
		remoteAddress: (remote) => findRemoteAddress(git, remote),
		commonFolder: () => findCommonFolder(git),
		isPushed: (commit) => isOnRemote(git, commit),
		committedAt: (commit) => findCommitTime(git, commit),
		compare: (request) => pinComparison(git, request),
		changes: (comparison) => listChanges(git, comparison),
		async text(blob) {
			let found: string | undefined;
			await readAll([blob], (_, text) => {
				found = text;
			});
			return found;
		},
		texts: readAll,
		blobAt: (revision, path) => findBlob(git, revision, path),
		filesAt: (revision) => listFiles(git, revision),
	};
}
