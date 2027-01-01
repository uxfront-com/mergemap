import { dirname } from "node:path";

import type { GitRepository, PinnedRevisions } from "@mergemap/git";

import { CommandError } from "./error";
import { remoteKey, repositoryIdOf, reviewIdOf } from "./identity";
import type { Options } from "./options";
import { askNumber, canAsk, say } from "./terminal";

/** What a review goes by, before its base is known. */
export interface DescribedReview {
	/** The target as it was given, or the default branch. */
	target: string;
	/** The target's full ref name, when it has one. */
	targetRef?: string;
	/** The head's commit. */
	head: string;
	/** Whether the head is a branch, and not a commit. */
	isBranch: boolean;
	/** The head's branch, or its short commit ID. */
	title: string;
	/** The remote that the target is on, or the main one. */
	remote?: { key: string; address: string };
	repositoryId: string;
	reviewId: string;
}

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
async function chooseBase(candidates: Array<string>, signal: AbortSignal): Promise<string> {
	say("The target and the head have several merge bases, so the base has to be chosen:");
	for (const [index, candidate] of candidates.entries()) {
		say(`  ${index + 1}. ${candidate}`);
	}
	const number = canAsk()
		? await askNumber(`Which one? Type its number: `, candidates.length, signal)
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
 * Reads what a review goes by from its repository, and prints nothing.
 *
 * @throws GitError or CommandError when the target or the head can't be told.
 */
export async function describeReview(
	repository: GitRepository,
	options: Pick<Options, "target" | "head">,
): Promise<DescribedReview> {
	const remotes = await repository.remotes();
	const target = options.target ?? (await defaultTarget(repository, remotes));
	const [targetRef, headRef] = [
		await repository.refName(target),
		await repository.refName(options.head),
	];
	const targetTip = await repository.resolve(target);
	const head = await repository.resolve(options.head);
	const headBranch = headRef !== undefined && branchPrefix.test(headRef) ? headRef : undefined;

	const name = remoteOf(targetRef, remotes);
	const address = name && (await repository.remoteAddress(name));
	const commonFolder = await repository.commonFolder();
	const repositoryId = repositoryIdOf(address, commonFolder);
	return {
		target,
		targetRef,
		head,
		isBranch: headBranch !== undefined,
		title: headBranch?.replace(branchPrefix, "") ?? shortCommit(head),
		remote: address ? { key: remoteKey(address, dirname(commonFolder)), address } : undefined,
		repositoryId,
		reviewId: reviewIdOf(repositoryId, targetRef ?? targetTip, headBranch ?? head),
	};
}

/**
 * Settles which commits to compare, and prints them. It asks for the base when there are several.
 *
 * @param pinned The commits of a pull request as its provider has them, which are taken as they are.
 * @param targetBranch The branch that pull request merges into, when the service named it.
 * @param signal Ends the question.
 * @throws GitError or CommandError when the comparison can't be settled.
 */
export async function chooseComparison(
	repository: GitRepository,
	options: Pick<Options, "target" | "head" | "base">,
	{
		review,
		pinned,
		targetBranch = "the pull request's target",
		signal = new AbortController().signal,
	}: {
		review?: DescribedReview;
		pinned?: PinnedRevisions;
		targetBranch?: string;
		signal?: AbortSignal;
	} = {},
): Promise<ChosenComparison> {
	const described = review ?? (await describeReview(repository, options));
	const { target, targetRef, repositoryId, reviewId, title, isBranch } = described;
	const revisions = pinned ?? (await compareHere(repository, { ...options, target }, signal));

	const baseNames: Partial<Record<PinnedRevisions["method"], string>> = {
		"merge-base": "the merge base",
		provider: "the pull request's base",
	};
	const baseName = baseNames[revisions.method] ?? options.base ?? "chosen by number";
	// The branch compared with here says nothing about where the pull request goes.
	const targetName = pinned ? targetBranch : (targetRef?.replace(branchPrefix, "") ?? target);
	say(`Target  ${revisions.targetTip}  ${targetName}`);
	say(`Base    ${revisions.base}  ${baseName}`);
	say(`Head    ${revisions.head}  ${isBranch ? title : options.head}`);
	return {
		repositoryId,
		reviewId,
		title,
		revisions,
		isPushed: pinned !== undefined || (await repository.isPushed(revisions.head)),
	};
}

/** The revisions as this repository has them. */
async function compareHere(
	repository: GitRepository,
	{ target, head, base: given }: { target: string; head: string; base?: string },
	signal: AbortSignal,
): Promise<PinnedRevisions> {
	const compare = (base: string | undefined) =>
		repository.compare({
			target,
			head,
			base: base === undefined ? undefined : { revision: base, method: "explicit" },
		});
	let compared = await compare(given);
	if (compared.status === "ambiguous") {
		compared = await compare(await chooseBase(compared.candidates, signal));
	}
	if (compared.status === "ambiguous") {
		throw new Error("A comparison with an exact base can't be ambiguous.");
	}
	return compared.revisions;
}
