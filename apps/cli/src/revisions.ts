import type { GitRepository, PinnedRevisions } from "@mergemap/git";

import { CommandError } from "./error";
import { repositoryIdOf, reviewIdOf } from "./identity";
import type { Options } from "./options";
import { askNumber, canAsk, say } from "./terminal";

/** A comparison that is settled, and what it goes by. */
export interface ChosenComparison {
	repositoryId: string;
	reviewId: string;
	/** The head's branch, or its short commit ID. */
	title: string;
	revisions: PinnedRevisions;
	/** Whether a remote-tracking branch has the head. */
	isPushed: boolean;
}

const branchPrefix = /^refs\/(?:heads|remotes)\//;

/** The first digits of a commit ID, as the reader shows them. */
export const shortCommit = (commit: string): string => commit.slice(0, 7);

/** `origin`, or the only remote there is. */
const mainRemote = (remotes: Array<string>): string | undefined =>
	remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0] : undefined;

/** The default branch to compare with, by its full name. */
async function defaultTarget(repository: GitRepository, remotes: Array<string>): Promise<string> {
	const remote = mainRemote(remotes);
	const branch = remote && (await repository.defaultBranch(remote));
	if (branch === undefined) {
		throw new CommandError(
			"Mergemap can't tell which branch to compare with. Name it, like --target main.",
		);
	}
	return branch;
}

/** The remote a target is on, or the main one when the target names none. */
const remoteOf = (target: string | undefined, remotes: Array<string>): string | undefined =>
	remotes
		.filter((remote) => target?.startsWith(`refs/remotes/${remote}/`))
		// A remote's name can hold a slash, so the longest one that fits is the one.
		.sort((a, b) => b.length - a.length)[0] ?? mainRemote(remotes);

/** Asks which of several merge bases to compare from. */
async function chooseBase(candidates: Array<string>): Promise<string> {
	say("The target and the head have several merge bases, so the base has to be chosen:");
	for (const [index, candidate] of candidates.entries()) {
		say(`  ${index + 1}. ${candidate}`);
	}
	const number = canAsk()
		? await askNumber(`Which one? Type its number: `, candidates.length)
		: undefined;
	const chosen = number === undefined ? undefined : candidates[number - 1];
	if (chosen === undefined) {
		throw new CommandError(
			`No base was chosen. Run mergemap again with one of them, like --base ${candidates[0]}.`,
		);
	}
	return chosen;
}

/**
 * Settles which commits to compare, and prints them. It asks for the base when there are several.
 *
 * @throws GitError or CommandError when the comparison can't be settled.
 */
export async function chooseComparison(
	repository: GitRepository,
	options: Pick<Options, "target" | "head" | "base">,
): Promise<ChosenComparison> {
	const remotes = await repository.remotes();
	const target = options.target ?? (await defaultTarget(repository, remotes));
	const compare = (base: string | undefined) =>
		repository.compare({
			target,
			head: options.head,
			base: base === undefined ? undefined : { revision: base, method: "explicit" },
		});
	const [targetRef, headRef] = [
		await repository.refName(target),
		await repository.refName(options.head),
	];
	let compared = await compare(options.base);
	if (compared.status === "ambiguous") {
		compared = await compare(await chooseBase(compared.candidates));
	}
	if (compared.status === "ambiguous") {
		throw new Error("A comparison with an exact base can't be ambiguous.");
	}
	const { revisions } = compared;

	const headBranch = headRef !== undefined && branchPrefix.test(headRef) ? headRef : undefined;
	const title = headBranch?.replace(branchPrefix, "") ?? shortCommit(revisions.head);
	const baseName =
		revisions.method === "merge-base" ? "the merge base" : (options.base ?? "chosen by number");
	say(`Target  ${revisions.targetTip}  ${targetRef?.replace(branchPrefix, "") ?? target}`);
	say(`Base    ${revisions.base}  ${baseName}`);
	say(`Head    ${revisions.head}  ${headBranch === undefined ? options.head : title}`);

	const remote = remoteOf(targetRef, remotes);
	const repositoryId = repositoryIdOf(
		remote && (await repository.remoteAddress(remote)),
		await repository.commonFolder(),
	);
	return {
		repositoryId,
		reviewId: reviewIdOf(
			repositoryId,
			targetRef ?? revisions.targetTip,
			headBranch ?? revisions.head,
		),
		title,
		revisions,
		isPushed: await repository.isPushed(revisions.head),
	};
}
