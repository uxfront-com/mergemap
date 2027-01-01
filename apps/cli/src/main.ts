import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { SemanticIndex } from "@mergemap/analyzer";
import type { BehaviorChange, Evidence, Pattern, SnapshotManifest } from "@mergemap/contracts";
import { openRepository, pullRequestsAt } from "@mergemap/git";
import type { GitRepository } from "@mergemap/git";
import { openDraft } from "@mergemap/snapshot";
import type { SnapshotDraft } from "@mergemap/snapshot";
import type { LocalStore, SavedGroups } from "@mergemap/sqlite";

import { analyzeDraft } from "./analysis";
import { readAppFiles } from "./app-files";
import { openBrowser } from "./browser";
import { moveReview } from "./carry";
import { dataFolder } from "./data-folder";
import { aborted, INTERRUPTED, takeSignals } from "./ending";
import { messageOf } from "./error";
import { indexWarnings, readIndexFiles } from "./index-files";
import { findKeychain } from "./keychain";
import { localHost } from "./local-host";
import { readCommand } from "./options";
import type { Options } from "./options";
import { patternsIn, searchNotices, withSearch } from "./patterns";
import { chooseComparison, describeReview, shortCommit } from "./revisions";
import type { ChosenComparison } from "./revisions";
import { serve } from "./server";
import { openCurrentStore } from "./session";
import type { Session } from "./session";
import { shareOpened, shareReview } from "./share";
import type { NotSharing, Sharing } from "./share";
import { staysHere } from "./share-words";
import { signIn } from "./sign-in";
import type { SignInTools } from "./sign-in";
import { signOut } from "./sign-out";
import { askNumber, askText, askYesNo, canAsk, complain, endWithReader, say } from "./terminal";
import { startTimes } from "./times";
import type { Times } from "./times";

/** How long the store may take to open before the wait needs a reason. */
const QUIET_WAIT_MS = 1000;

/** How many problems with descriptions the page shows. The terminal has them all. */
const SHOWN_PROBLEMS = 5;

const notPushed = "This head isn't on any remote-tracking branch, so it isn't pushed.";

/** Where the build puts the review app, beside this file. */
const appFolder = join(import.meta.dirname, "web");

async function openStoreHere(options?: { alone: boolean }) {
	const timer = setTimeout(
		() => say("Another Mergemap is using the store. Waiting for it to finish."),
		QUIET_WAIT_MS,
	);
	try {
		return await openCurrentStore(dataFolder(), say, options);
	} finally {
		clearTimeout(timer);
	}
}

async function clearCache(): Promise<number> {
	const { store } = await openStoreHere();
	try {
		await store.snapshots.clear();
	} finally {
		await store.close();
	}
	say("The saved analyses are cleared. Your marks, comments and decisions are still here.");
	return 0;
}

/** A snapshot to open, and what the reviewer has to know about it. */
interface Opening {
	manifest: SnapshotManifest;
	behaviorChanges: Array<BehaviorChange>;
	evidence: Array<Evidence>;
	patterns: Array<Pattern>;
	notices: Array<string>;
	/** A sentence for each citation of a description that gives no link. */
	citationProblems: Array<string>;
	/** Whether this run settled which marks carry, as `moveReview` says. */
	areMarksRuledOn: boolean;
}

/** What the page says of the descriptions that aren't used. */
function descriptionNotices(problems: Array<string>): Array<string> {
	const more = problems.length - SHOWN_PROBLEMS;
	return [
		...problems.slice(0, SHOWN_PROBLEMS),
		...(more > 0
			? [`${more} more ${more === 1 ? "problem" : "problems"} with descriptions: see the terminal.`]
			: []),
	];
}

/** What the reviewer has to know when the review can't hold every link the change affects. */
const leftOutNotice = (count: number): string =>
	`This change also affects ${count.toLocaleString("en-US")} ${
		count === 1 ? "link" : "links"
	} between unchanged files that ${count === 1 ? "isn't" : "aren't"} in the review.`;

/**
 * The snapshot with its groups and how the search for them ended, and with what the reviewer has to
 * know when there are none.
 */
function withGroups(
	found: Omit<Opening, "patterns">,
	{ search, patterns = [] }: Partial<SavedGroups> = {},
): Opening {
	const opening = { ...found, manifest: withSearch(found.manifest, search) };
	const notice = search && searchNotices[search];
	if (notice === undefined) {
		return { ...opening, patterns };
	}
	say(notice);
	return { ...opening, patterns, notices: [...opening.notices, notice] };
}

/**
 * Analyzes the draft, saves it with its groups, and makes it the review's current snapshot. That
 * comes last, since the page of another run on the review goes on to it at once. The reviewer's marks
 * go with it.
 */
async function makeSnapshot(
	repository: GitRepository,
	draft: SnapshotDraft,
	{ reviewId, revisions, isPushed }: ChosenComparison,
	indexes: Array<SemanticIndex>,
	store: LocalStore,
	signal: AbortSignal,
): Promise<Opening> {
	const { messages, leftOut } = await analyzeDraft(repository, draft, revisions, indexes, signal);
	const unusedIndexes = indexWarnings(messages);
	for (const warning of unusedIndexes) {
		say(warning);
	}
	if (leftOut > 0) {
		say(
			`The comparison is too large to analyze whole, so ${leftOut} unchanged files were left out.`,
		);
	}
	let groups: SavedGroups | undefined;
	const { leftOutLinks, ...found } = await draft.finish(messages, {
		async save(made, patches, changes, records) {
			groups = await patternsIn(repository, made, signal, complain);
			signal.throwIfAborted();
			await store.snapshots.save(made, patches, changes, records, groups);
		},
	});
	const { manifest, behaviorChanges, evidence, citationProblems } = found;
	const patterns = groups?.patterns ?? [];
	const opened = { manifest, behaviorChanges, patterns };
	const areMarksRuledOn = await moveReview(store, reviewId, opened, say);
	for (const problem of citationProblems) {
		say(problem);
	}
	const notices = descriptionNotices(draft.descriptionProblems);
	if (leftOutLinks > 0) {
		const notice = leftOutNotice(leftOutLinks);
		say(notice);
		notices.unshift(notice);
	}
	const opening = {
		manifest,
		behaviorChanges,
		evidence,
		notices: [...unusedIndexes, ...(isPushed ? [] : [notPushed]), ...notices],
		citationProblems,
		areMarksRuledOn,
	};
	return withGroups(opening, groups);
}

/** The review's snapshot from an earlier run, or nothing when there's none this version can read. */
async function earlierSnapshot(
	reviewId: string,
	store: LocalStore,
): Promise<
	| (Omit<Opening, "patterns" | "notices" | "citationProblems" | "areMarksRuledOn"> & {
			groups?: SavedGroups;
	  })
	| undefined
> {
	const snapshotId = await store.reviews.snapshotId(reviewId);
	if (snapshotId === undefined) {
		return undefined;
	}
	try {
		const manifest = await store.snapshots.manifest(snapshotId);
		const behaviorChanges = await store.snapshots.behaviorChanges(snapshotId);
		const evidence = await store.snapshots.evidence(snapshotId);
		const groups = await store.snapshots.groups(snapshotId);
		return (
			manifest && behaviorChanges && evidence && { manifest, behaviorChanges, evidence, groups }
		);
	} catch (error) {
		complain(error);
		return undefined;
	}
}

/** The path of the first patch: a file that has one, or else the first that changed. */
function firstPage(reviewId: string, { files }: SnapshotManifest): string {
	const file = files.find(({ patch }) => patch === "complete") ?? files[0];
	const query = file === undefined ? "" : `?file=${encodeURIComponent(file.fileId)}`;
	return `/reviews/${encodeURIComponent(reviewId)}/review-changes${query}`;
}

const isEnded = (sharing: Sharing | NotSharing): boolean =>
	"signInNeeded" in sharing && sharing.signInNeeded;

/** Serves a review until the command is told to end. */
async function serveUntilEnded(
	repository: GitRepository,
	{ reviewId, title }: ChosenComparison,
	{
		manifest,
		behaviorChanges,
		evidence,
		patterns,
		notices,
		citationProblems,
		areMarksRuledOn,
	}: Opening,
	sharing: Sharing | NotSharing,
	store: LocalStore,
	options: Options,
	times: Times,
	signal: AbortSignal,
): Promise<void> {
	const loop =
		"service" in sharing
			? await shareOpened(
					sharing,
					{ reviewId, manifest, behaviorChanges, evidence, patterns },
					store,
					{
						directory: dataFolder(),
						say,
						report: complain,
					},
					{ areMarksRuledOn },
				)
			: undefined;
	const host = localHost(
		store,
		repository,
		{ reviewId, title, manifest, behaviorChanges, evidence, patterns },
		complain,
		loop?.changed,
	);
	const server = await serve({
		host,
		run: {
			reviewId,
			snapshotId: manifest.snapshotId,
			latest: host.latest,
			notices,
			citationProblems,
			reviews: store.reviews,
			drafts: store.drafts,
			reached: times.reached,
			sync: async () =>
				loop?.state() ?? { isSharing: false, signInNeeded: isEnded(sharing), items: [] },
			syncNow: async () => loop?.syncNow(),
		},
		files: readAppFiles(appFolder),
		page: firstPage(reviewId, manifest),
		opened: times.opened,
	});
	try {
		say(`Open the review: ${server.link}`);
		say("The link works once. Press Ctrl+C to stop.");
		times.link();
		if (options.open && !signal.aborted) {
			await openBrowser(server.link);
		}
		loop?.start();
		await aborted(signal);
	} finally {
		await server.close();
		await loop?.stop();
	}
	times.end();
}

/** What a run settles before it opens the store. */
interface Prepared {
	repository: GitRepository;
	indexes: Array<SemanticIndex>;
	comparison: ChosenComparison;
	draft: SnapshotDraft;
	sharing: Sharing | NotSharing;
	times: Times;
}

/** Settles whether to share the review and what to compare, and reads what changed. */
async function prepare(
	options: Options,
	signal: AbortSignal,
	signInHere: () => Promise<number>,
): Promise<Prepared> {
	const indexes = readIndexFiles(options.indexes);
	const repository = await openRepository(".");
	const described = await describeReview(repository, options);
	const sharing = await shareReview(repository, described, options, {
		directory: dataFolder(),
		address: process.env.MERGEMAP_SERVICE,
		findKeychain: () => findKeychain(say),
		signIn: signInHere,
		questions: canAsk()
			? {
					yesNo: (question) => askYesNo(question, signal),
					number: (question, last) => askNumber(question, last, signal),
					text: (question) => askText(question, signal),
				}
			: undefined,
		findPulls: (address, commit) => pullRequestsAt(address, commit, { signal }),
		say,
		report: complain,
		signal,
	});
	const shared = "service" in sharing ? sharing : undefined;
	const comparison = await chooseComparison(repository, options, {
		review: described,
		pinned: shared?.revisions,
		targetBranch: shared?.pinned?.targetBranch,
		signal,
	});
	if (!comparison.isPushed) {
		say(notPushed);
	}
	say("Only committed work is reviewed.");

	const times = startTimes(say);
	const { repositoryId, revisions } = comparison;
	const draft = await openDraft(repository, { repositoryId, revisions });
	return { repository, indexes, comparison, draft, sharing, times };
}

/** What a run shares, unless somebody else signed in while it asked. */
function sharedAs(
	sharing: Sharing | NotSharing,
	session: Session | undefined,
): Sharing | NotSharing {
	if ("session" in sharing && sharing.session.credentialId !== session?.credentialId) {
		say(`The sign-in on this machine changed meanwhile. ${staysHere}`);
		return { signInNeeded: false };
	}
	return sharing;
}

async function review(options: Options): Promise<number> {
	const signal = takeSignals();
	let signingIn: Promise<unknown> | undefined;
	const signInHere = () => {
		const code = signIn(signInTools(options.open, signal));
		signingIn = code.catch(() => {});
		return code;
	};
	const prepared = await Promise.race([
		prepare(options, signal, signInHere).catch((error: unknown) => {
			if (signal.aborted) {
				return "ended" as const;
			}
			throw error;
		}),
		// Nothing is open yet, so Ctrl+C ends the command at once, also while renames are searched for.
		aborted(signal),
	]);
	if (prepared === "ended") {
		// A credential that was just given has to end first.
		await signingIn;
		return INTERRUPTED;
	}
	const { repository, indexes, comparison, draft, times } = prepared;
	const { reviewId, revisions } = comparison;
	if (!draft.files.some(({ changed }) => changed)) {
		const [base, head] = [revisions.base, revisions.head].map(shortCommit);
		say(`Nothing changed from ${base} to ${head}, so there is no review to open.`);
		return 0;
	}

	for (const problem of draft.descriptionProblems) {
		say(problem);
	}

	const opened = await Promise.race([openStoreHere(), aborted(signal)]);
	if (opened === "ended") {
		return INTERRUPTED;
	}
	const { store, session } = opened;
	if (session !== undefined) {
		say(`Signed in as ${session.name}.`);
	}
	const sharing = sharedAs(prepared.sharing, session);
	try {
		const made = await Promise.race([
			makeSnapshot(repository, draft, comparison, indexes, store, signal).catch(
				(error: unknown) => ({
					error,
				}),
			),
			aborted(signal),
		]);
		if (made === "ended" || signal.aborted) {
			say("The analysis was stopped.");
			return INTERRUPTED;
		}
		let opening: Opening;
		if ("error" in made) {
			complain(made.error);
			say(`The analysis failed after ${times.elapsed()}.`);
			const saved = await earlierSnapshot(reviewId, store);
			if (saved === undefined) {
				return 1;
			}
			// A snapshot from before its groups were saved has to be searched.
			const { groups = await patternsIn(repository, saved.manifest, signal, complain), ...rest } =
				saved;
			if (signal.aborted) {
				say("The analysis was stopped.");
				return INTERRUPTED;
			}
			const { comparison: compared } = saved.manifest;
			const [base, head] = [compared.base, compared.head].map(shortCommit);
			const earlier = `This is the earlier review, from ${base} to ${head}.`;
			say(earlier);
			const notices = [messageOf(made.error), earlier];
			const about = { notices, citationProblems: [], areMarksRuledOn: true };
			opening = withGroups({ ...rest, ...about }, groups);
		} else {
			opening = made;
			say(`Analysis: ${times.elapsed()}`);
		}
		await serveUntilEnded(repository, comparison, opening, sharing, store, options, times, signal);
		return INTERRUPTED;
	} finally {
		await store.close();
	}
}

/** What signing in and out both need from this machine. */
const accountTools = (signal: AbortSignal) => ({
	directory: dataFolder(),
	findKeychain: () => findKeychain(say),
	ask: canAsk() ? (question: string) => askYesNo(question, signal) : undefined,
	say,
	now: Date.now,
	signal,
});

const signInTools = (isOpening: boolean, signal: AbortSignal): SignInTools => ({
	...accountTools(signal),
	address: process.env.MERGEMAP_SERVICE,
	open: isOpening ? (page) => openBrowser(page) : undefined,
	wait: (ms, stopping) => sleep(ms, undefined, { signal: stopping }),
});

async function run(): Promise<number> {
	const command = readCommand(process.argv.slice(2));
	switch (command.name) {
		case "sign-in":
			return signIn(signInTools(command.open, takeSignals()));
		case "sign-out":
			return signOut({
				...accountTools(takeSignals()),
				discardUnsent: command.discardUnsent,
				openStore: () => openStoreHere({ alone: true }),
			});
		case "review":
			return command.options.clearCache ? clearCache() : review(command.options);
	}
}

endWithReader();
let code = 1;
try {
	code = await run();
} catch (error) {
	complain(error);
}
// The exit is explicit, since work that was cut short may still hold the process.
process.exit(code);
