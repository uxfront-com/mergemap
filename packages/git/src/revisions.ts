import { readFile } from "node:fs/promises";

import type { Comparison } from "@mergemap/contracts";

import { GitError } from "./error";
import type { Git } from "./process";

/** The commits a comparison reads, and how its base was chosen. */
export type PinnedRevisions = Pick<Comparison, "targetTip" | "base" | "head" | "method">;

export interface PinnedComparison {
	status: "pinned";
	revisions: PinnedRevisions;
}

/** A comparison with several merge bases. Someone has to choose one, and compare again with it. */
export interface AmbiguousComparison {
	status: "ambiguous";
	targetTip: string;
	head: string;
	candidates: Array<string>;
}

/** The revisions to compare, each by any name Git knows it by. */
export interface ComparisonRequest {
	target: string;
	head: string;
	/** An exact base, and who chose it: the reviewer, or the provider of the pull request. */
	base?: { revision: string; method: "explicit" | "provider" };
}

/** The contract's `ObjectId`: a full SHA-1 or SHA-256 object ID. */
export const objectIdPattern = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

const unknownRevision = (revision: string): GitError =>
	new GitError("unknown-revision", `The repository has no commit ${JSON.stringify(revision)}.`);

/** Refuses anything but a full object ID, before Git could read it as a name or an option. */
export function checkObjectId(id: string): void {
	if (!objectIdPattern.test(id)) {
		throw unknownRevision(id);
	}
}

/**
 * The commit ID a revision names.
 *
 * @throws GitError `unknown-revision` when it names no commit, or more than one.
 */
export async function resolveRevision(git: Git, revision: string): Promise<string> {
	if (revision === "" || revision.startsWith("-") || revision.includes("\0")) {
		throw unknownRevision(revision);
	}
	const { status, stdout } = await git.attempt([
		"rev-parse",
		"--verify",
		"--end-of-options",
		`${revision}^{commit}`,
	]);
	// `^main` succeeds too, and prints an ID with a `^` before it.
	const id = stdout.toString().trimEnd();
	if (status !== 0 || !objectIdPattern.test(id)) {
		throw unknownRevision(revision);
	}
	return id;
}

const MS_PER_SECOND = 1000;
/** The last second of the year 9999, the last one that RFC 3339 can write. */
const LAST_SECOND = 253_402_300_799;

/**
 * When a commit was committed, as the commit itself says. A time that RFC 3339 can't write gives
 * the nearest one it can.
 */
export async function findCommitTime(git: Git, commit: string): Promise<string> {
	checkObjectId(commit);
	// `git log` would read settings of the repository, and one of them runs a program.
	const text = (await git.read(["cat-file", "commit", commit])).toString();
	// The message comes after the first blank line, and may have a line like the header's.
	const [header = ""] = text.split("\n\n", 1);
	const seconds = Number(/^committer .*> (-?\d+) [+-]\d+$/m.exec(header)?.[1] ?? 0);
	const known = Math.min(Math.max(seconds, 0), LAST_SECOND);
	return new Date(known * MS_PER_SECOND).toISOString();
}

const linesOf = (output: Buffer): Array<string> => output.toString().split("\n").filter(Boolean);

/** The commits a shallow clone's history was cut at. None in a full clone. */
async function cutCommits(git: Git): Promise<Set<string>> {
	const shallow = await git.read(["rev-parse", "--is-shallow-repository"]);
	if (shallow.toString().trim() !== "true") {
		return new Set();
	}
	const path = await git.read(["rev-parse", "--path-format=absolute", "--git-path", "shallow"]);
	return new Set(linesOf(await readFile(path.toString().replace(/\n$/, ""))));
}

/**
 * Whether a cut could have changed the bases. A cut commit in the history of every base can't:
 * all it hides is older than each of them. Any other one could hide a newer common ancestor, or
 * that one base is an ancestor of another.
 */
async function isCutShort(
	git: Git,
	target: string,
	head: string,
	bases: Array<string>,
	cut: Set<string>,
): Promise<boolean> {
	for (const base of bases) {
		const outside = await git.read(["rev-list", target, head, "--not", base, "--"]);
		if (linesOf(outside).some((commit) => cut.has(commit))) {
			return true;
		}
	}
	return false;
}

/**
 * Every merge base of two commits, best ones only.
 *
 * @throws GitError `no-common-history`, or `shallow-history` when the clone was cut before the
 * answer is certain. For such a clone Git can give an older ancestor, alone or beside the right
 * base, and no error.
 */
async function mergeBases(git: Git, target: string, head: string): Promise<Array<string>> {
	const { status, stdout, stderr } = await git.attempt(["merge-base", "--all", target, head]);
	// Status 1 is Git's answer for two commits with no common ancestor.
	if (status !== 0 && status !== 1) {
		throw new GitError("failed", `git merge-base failed: ${stderr}`);
	}
	const bases = linesOf(stdout);
	const cut = await cutCommits(git);
	if (bases.length === 0 && cut.size === 0) {
		throw new GitError("no-common-history", `${target} and ${head} have no common history.`);
	}
	if (bases.length === 0 || (cut.size > 0 && (await isCutShort(git, target, head, bases, cut)))) {
		throw new GitError(
			"shallow-history",
			`This is a shallow clone, and its history stops before the merge base of ${target} and ${head} is certain. Fetch the rest with "git fetch --unshallow", or name the base.`,
		);
	}
	return bases;
}

/** Pins the revisions of a comparison to commits. An exact base is kept, whatever the merge base. */
export async function pinComparison(
	git: Git,
	request: ComparisonRequest,
): Promise<PinnedComparison | AmbiguousComparison> {
	const [targetTip, head, exactBase] = await Promise.all([
		resolveRevision(git, request.target),
		resolveRevision(git, request.head),
		request.base && resolveRevision(git, request.base.revision),
	]);
	if (request.base !== undefined && exactBase !== undefined) {
		const { method } = request.base;
		return { status: "pinned", revisions: { targetTip, base: exactBase, head, method } };
	}
	const candidates = await mergeBases(git, targetTip, head);
	const [base] = candidates;
	return base === undefined || candidates.length > 1
		? { status: "ambiguous", targetTip, head, candidates }
		: { status: "pinned", revisions: { targetTip, base, head, method: "merge-base" } };
}
