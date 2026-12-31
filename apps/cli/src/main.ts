import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { SnapshotManifest } from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import type { GitRepository } from "@mergemap/git";
import { openDraft } from "@mergemap/snapshot";
import type { SnapshotDraft } from "@mergemap/snapshot";
import type { LocalStore } from "@mergemap/sqlite";

import { analyzeDraft } from "./analysis";
import { readAppFiles } from "./app-files";
import { openBrowser } from "./browser";
import { dataFolder } from "./data-folder";
import { aborted, INTERRUPTED, takeSignals } from "./ending";
import { messageOf } from "./error";
import { findKeychain } from "./keychain";
import { localHost } from "./local-host";
import { readCommand } from "./options";
import type { Options } from "./options";
import { chooseComparison, shortCommit } from "./revisions";
import type { ChosenComparison } from "./revisions";
import { serve } from "./server";
import { openCurrentStore } from "./session";
import { signIn } from "./sign-in";
import { signOut } from "./sign-out";
import { askYesNo, canAsk, complain, endWithReader, say } from "./terminal";
import { startTimes } from "./times";
import type { Times } from "./times";

/** How long the store may take to open before the wait needs a reason. */
const QUIET_WAIT_MS = 1000;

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
	notices: Array<string>;
}

/** Analyzes the draft, saves it and makes it the review's current snapshot. */
async function makeSnapshot(
	repository: GitRepository,
	draft: SnapshotDraft,
	{ reviewId, revisions, isPushed }: ChosenComparison,
	store: LocalStore,
	signal: AbortSignal,
): Promise<Opening> {
	const { messages, leftOut } = await analyzeDraft(repository, draft, revisions, signal);
	if (leftOut > 0) {
		say(
			`The comparison is too large to analyze whole, so ${leftOut} unchanged files were left out.`,
		);
	}
	const { manifest } = await draft.finish(messages, store.snapshots);
	await store.reviews.setSnapshotId(reviewId, manifest.snapshotId);
	return { manifest, notices: isPushed ? [] : [notPushed] };
}

/** The review's snapshot from an earlier run, or nothing when there's none this version can read. */
async function earlierSnapshot(
	reviewId: string,
	store: LocalStore,
): Promise<SnapshotManifest | undefined> {
	const snapshotId = await store.reviews.snapshotId(reviewId);
	try {
		return snapshotId === undefined ? undefined : await store.snapshots.manifest(snapshotId);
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

/** Serves a review until the command is told to end. */
async function serveUntilEnded(
	repository: GitRepository,
	{ reviewId, title }: ChosenComparison,
	{ manifest, notices }: Opening,
	store: LocalStore,
	options: Options,
	times: Times,
	signal: AbortSignal,
): Promise<void> {
	const server = await serve({
		host: localHost(store, repository, { reviewId, title, manifest }, complain),
		run: { reviewId, manifest, notices, drafts: store.drafts, reached: times.reached },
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
		await aborted(signal);
	} finally {
		await server.close();
	}
	times.end();
}

async function review(options: Options): Promise<number> {
	const repository = await openRepository(".");
	const comparison = await chooseComparison(repository, options);
	const { repositoryId, reviewId, revisions } = comparison;
	if (!comparison.isPushed) {
		say(notPushed);
	}
	say("Only committed work is reviewed.");

	const times = startTimes(say);
	// Nothing is open yet, so Ctrl+C ends the command at once, also while renames are searched for.
	const draft = await openDraft(repository, { repositoryId, revisions });
	if (!draft.files.some(({ changed }) => changed)) {
		const [base, head] = [revisions.base, revisions.head].map(shortCommit);
		say(`Nothing changed from ${base} to ${head}, so there is no review to open.`);
		return 0;
	}

	const { store, session } = await openStoreHere();
	if (session !== undefined) {
		say(`Signed in as ${session.name}.`);
	}
	const signal = takeSignals();
	try {
		const made = await Promise.race([
			makeSnapshot(repository, draft, comparison, store, signal).catch((error: unknown) => ({
				error,
			})),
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
			const manifest = await earlierSnapshot(reviewId, store);
			if (manifest === undefined) {
				return 1;
			}
			const [base, head] = [manifest.comparison.base, manifest.comparison.head].map(shortCommit);
			const earlier = `This is the earlier review, from ${base} to ${head}.`;
			say(earlier);
			opening = { manifest, notices: [messageOf(made.error), earlier] };
		} else {
			opening = made;
			say(`Analysis: ${times.elapsed()}`);
		}
		await serveUntilEnded(repository, comparison, opening, store, options, times, signal);
		return INTERRUPTED;
	} finally {
		await store.close();
	}
}

/** What signing in and out both need from this machine. */
function accountTools() {
	const signal = takeSignals();
	return {
		directory: dataFolder(),
		findKeychain: () => findKeychain(say),
		ask: canAsk() ? (question: string) => askYesNo(question, signal) : undefined,
		say,
		now: Date.now,
		signal,
	};
}

async function run(): Promise<number> {
	const command = readCommand(process.argv.slice(2));
	switch (command.name) {
		case "sign-in":
			return signIn({
				...accountTools(),
				address: process.env.MERGEMAP_SERVICE,
				open: command.open ? (page) => openBrowser(page) : undefined,
				wait: (ms, signal) => sleep(ms, undefined, { signal }),
			});
		case "sign-out":
			return signOut({
				...accountTools(),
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
