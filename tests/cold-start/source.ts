import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

import type { Case } from "./cases";
import { pinProblems, rowsOf } from "./checks";
import type { Row } from "./checks";

// The pinned pull request's repository, and what Git says of it.

const TARGET_REF = "refs/cold-start/target";
const HEAD_REF = "refs/cold-start/head";

/** Runs Git and gives what it printed. */
export const git = (folder: string, ...args: Array<string>): string =>
	execFileSync("git", ["-C", folder, ...args], {
		stdio: ["ignore", "pipe", "pipe"],
		maxBuffer: 2 ** 28,
	}).toString();

/** The commit that the fetched pull request starts from. */
function baseOf(folder: string): string {
	// A pull request merged with its own commits is part of its target now, so it's compared with
	// the target from before the merge.
	const since = git(
		folder,
		"rev-list",
		"--first-parent",
		"--ancestry-path",
		`${HEAD_REF}..${TARGET_REF}`,
	);
	const merge = since.trim().split("\n").at(-1);
	return git(folder, "merge-base", merge ? `${merge}^1` : TARGET_REF, HEAD_REF).trim();
}

/**
 * Fetches the pull request into a bare repository, once, and holds it to the pin each time.
 *
 * @throws Error when the pull request has another base or head.
 */
export function fetchSource(folder: string, pinned: Case, address: string): void {
	if (!existsSync(folder)) {
		execFileSync("git", ["init", "--quiet", "--bare", folder], { stdio: "pipe" });
	}
	// The refs are written last, so a fetch that stopped halfway is done again.
	if (git(folder, "for-each-ref", TARGET_REF, HEAD_REF).trim().split("\n").length < 2) {
		git(
			folder,
			"fetch",
			"--quiet",
			"--no-tags",
			address,
			`+HEAD:${TARGET_REF}`,
			`+refs/pull/${pinned.pull}/head:${HEAD_REF}`,
		);
	}
	const problems = pinProblems(pinned, {
		base: baseOf(folder),
		head: git(folder, "rev-parse", HEAD_REF).trim(),
	});
	if (problems.length > 0) {
		throw new Error(problems.join(" "));
	}
}

/** Clones the source as a reviewer's checkout of the pull request, with `origin` on GitHub. */
export function checkOut(source: string, folder: string, pinned: Case): void {
	const { repository, target, base, head } = pinned;
	execFileSync("git", ["clone", "--quiet", "--no-checkout", "--no-hardlinks", source, folder], {
		stdio: "pipe",
	});
	git(folder, "remote", "set-url", "origin", `https://github.com/${repository}.git`);
	git(folder, "update-ref", `refs/remotes/origin/${target}`, base);
	git(folder, "symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${target}`);
	git(folder, "checkout", "--quiet", "--detach", head);
}

type Commits = Pick<Case, "base" | "head">;

/** The changed paths between the commits, with a rename as its two, like `D old.ts`. */
export function changedPaths(folder: string, { base, head }: Commits): Array<string> {
	const printed = git(folder, "diff", "--name-status", "--no-renames", "-z", base, head);
	const fields = printed.split("\0").slice(0, -1);
	return fields.flatMap((status, index) => {
		if (index % 2 !== 0) {
			return [];
		}
		// Git says `T` where a path now holds another kind of file, which the page calls modified.
		return [`${status === "T" ? "M" : status} ${fields[index + 1]}`];
	});
}

/** The renames that Git finds between the commits, as `old.ts > new.ts`. */
export function renames(folder: string, { base, head }: Commits): Array<string> {
	const options = ["--name-status", "-M", "--diff-filter=R", "-z"];
	const fields = git(folder, "diff", ...options, base, head).split("\0");
	return fields.flatMap((_, index) =>
		index % 3 === 0 && index + 2 < fields.length
			? [`${fields[index + 1]} > ${fields[index + 2]}`]
			: [],
	);
}

/** One file's diff between the commits, at each path it has had. */
export function patchRows(
	folder: string,
	{ base, head }: Commits,
	paths: Array<string>,
): Array<Row> {
	// The reviewer's own Git settings can't change what is compared.
	const options = ["-U3", "-M", "--no-color", "--no-ext-diff", "--no-textconv"];
	return rowsOf(git(folder, "diff", ...options, base, head, "--", ...paths));
}
