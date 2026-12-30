import { realpath } from "node:fs/promises";

import type { Git } from "./process";
import { checkObjectId, resolveRevision } from "./revisions";

const lineOf = (output: Buffer): string => output.toString().replace(/\n$/, "");

const linesOf = (output: Buffer): Array<string> => output.toString().split("\n").filter(Boolean);

/**
 * The full name of the ref a revision is, like `refs/heads/main`, or nothing when it's a commit
 * with no such name. `HEAD` gives the branch that is checked out.
 *
 * @throws GitError `unknown-revision` when it names no commit.
 */
export async function findRefName(git: Git, revision: string): Promise<string | undefined> {
	await resolveRevision(git, revision);
	const { stdout } = await git.attempt([
		"rev-parse",
		"--symbolic-full-name",
		"--verify",
		"--quiet",
		"--end-of-options",
		revision,
	]);
	return linesOf(stdout).find((line) => line.startsWith("refs/"));
}

/** The names of the remotes, as Git lists them. */
export async function listRemotes(git: Git): Promise<Array<string>> {
	return linesOf(await git.read(["remote"]));
}

/** Whether a ref leads to a commit. */
async function isRef(git: Git, name: string): Promise<boolean> {
	const { status } = await git.attempt(["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
	return status === 0;
}

/**
 * The remote-tracking branch of a remote's default branch. Where Git has no record of it, it's the
 * remote's `main` or `master` if exactly one is there. Nothing otherwise.
 */
export async function findDefaultBranch(git: Git, remote: string): Promise<string | undefined> {
	const folder = `refs/remotes/${remote}`;
	const { status, stdout } = await git.attempt(["symbolic-ref", "--quiet", `${folder}/HEAD`]);
	const recorded = lineOf(stdout);
	// The record outlives a default branch that was renamed and pruned.
	if (status === 0 && (await isRef(git, recorded))) {
		return recorded;
	}
	const found: Array<string> = [];
	for (const name of ["main", "master"].map((branch) => `${folder}/${branch}`)) {
		if (await isRef(git, name)) {
			found.push(name);
		}
	}
	return found.length === 1 ? found[0] : undefined;
}

/**
 * A remote's address as the repository's own configuration has it, before any `insteadOf` of the
 * user's, or nothing when it has none there.
 */
export async function findRemoteAddress(git: Git, remote: string): Promise<string | undefined> {
	const { stdout } = await git.attempt([
		"config",
		"--local",
		"--null",
		"--get-all",
		`remote.${remote}.url`,
	]);
	// Git fetches from the first one.
	return stdout.toString().split("\0")[0] || undefined;
}

/** The real path of the folder that every worktree of the repository shares. */
export async function findCommonFolder(git: Git): Promise<string> {
	const path = await git.read(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
	return realpath(lineOf(path));
}

/** Whether a remote-tracking branch contains a commit. */
export async function isOnRemote(git: Git, commit: string): Promise<boolean> {
	checkObjectId(commit);
	const names = await git.read(["for-each-ref", "--count=1", "--contains", commit, "refs/remotes"]);
	return names.length > 0;
}
