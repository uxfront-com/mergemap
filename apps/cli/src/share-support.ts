import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { SnapshotManifest } from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import { createRepository, temporaryFolder, write } from "@mergemap/git/test-support";
import type { TestRepository } from "@mergemap/git/test-support";
import { draftOf, finished } from "@mergemap/snapshot/test-support";
import type { LocalReview } from "@mergemap/sync";
import { standIn } from "@mergemap/sync/test-support";
import type { PullRequest } from "@mergemap/sync/test-support";
import { onTestFinished, vi } from "vitest";

import type { Questions } from "./destination";
import { findKeychain } from "./keychain";
import type { Options } from "./options";
import { describeReview } from "./revisions";
import type { DescribedReview } from "./revisions";
import { openCurrentStore } from "./session";
import { shareOpened, shareReview } from "./share";
import type { NotSharing, Sharing, ShareTools } from "./share";
import { signIn } from "./sign-in";
import type { SyncLoop } from "./sync-loop";
import { ada, makeKeychain, refuseRealKeychain, startService } from "./test-support";
import type { Person } from "./test-support";

// A checkout of a repository on GitHub, a service that shares its reviews, and a person who answers
// the command's questions. All of them are made up.

export const REPOSITORY = "acme/widgets";
export const PULL = 12;

function commitAll(repository: TestRepository, text: string): string {
	write(repository.folder, "src/orders/refund.ts", text);
	repository.git("add", "--all");
	repository.git("commit", "--quiet", "-m", "change");
	return repository.git("rev-parse", "HEAD");
}

/** A checkout on `feature`, whose remote is on GitHub and has moved on since the last fetch. */
export function gitHubCheckout() {
	const checkout = createRepository();
	checkout.git("remote", "add", "origin", `git@github.com:${REPOSITORY}.git`);
	const older = commitAll(checkout, "export const a = 0;\n");
	checkout.git("update-ref", "refs/remotes/origin/main", older);
	const base = commitAll(checkout, "export const a = 1;\n");
	checkout.git("branch", "--force", "target", base);
	checkout.git("checkout", "--quiet", "-b", "feature");
	const head = commitAll(checkout, "export const a = 2;\n");
	return { checkout, older, base, head, commit: (text: string) => commitAll(checkout, text) };
}

/** What a person answers, in order: a yes or a no, a number, a line, or nothing after Ctrl+D. */
export type Answers = Array<boolean | number | string | undefined>;

const wrong = (question: string) => new Error(`The answer to this is of another kind: ${question}`);

/** Plays a person in a terminal. A question it has no answer for fails the test. */
export function person(
	answers: Answers,
	onQuestion: (question: string) => void,
	thinkingMs = 0,
): Questions {
	const left = [...answers];
	const next = async (question: string) => {
		onQuestion(question);
		await sleep(thinkingMs);
		if (left.length === 0) {
			throw new Error(`Nobody answers: ${question}`);
		}
		return left.shift();
	};
	return {
		async yesNo(question) {
			const answer = await next(question);
			if (typeof answer !== "boolean") {
				throw wrong(question);
			}
			return answer;
		},
		async number(question) {
			const answer = await next(question);
			if (typeof answer !== "number" && answer !== undefined) {
				throw wrong(question);
			}
			return answer;
		},
		async text(question) {
			const answer = await next(question);
			if (typeof answer !== "string" && answer !== undefined) {
				throw wrong(question);
			}
			return answer;
		},
	};
}

interface RunOptions extends Partial<
	Pick<Options, "target" | "head" | "base" | "pull" | "policy">
> {
	/** The checkout to run in. */
	folder?: string;
	/** Nothing when there's no terminal. */
	answers?: Answers;
	/** How long each answer takes. */
	thinkingMs?: number;
	address?: string;
	findPulls?: ShareTools["findPulls"];
	signal?: AbortSignal;
	directory?: string;
}

/** What one run came to, up to the analysis. */
export interface Run {
	sharing: Sharing | NotSharing;
	described: DescribedReview;
	/** Every line and every question, in order. */
	lines: Array<string>;
	questions: Array<string>;
	/** Everything it said, as one text. */
	output(): string;
}

/** Everything a run of the command needs to share, with a service nobody has signed in to yet. */
export async function setUp({
	policy = "structured-evidence",
	repositories,
}: { policy?: string; repositories?: Array<string> } = {}) {
	const { checkout, base, head, older, commit } = gitHubCheckout();
	/** The pull requests that GitHub has, by number. */
	const pulls = new Map<number, PullRequest>([
		[PULL, { repositoryId: "repo_there", targetTip: base, base, head }],
	]);
	const hosted = await standIn({
		policy,
		repositories,
		readPull: (number) => pulls.get(number) ?? "none",
	});
	const service = await startService({ hosted });
	service.approveAll(ada);
	const directory = join(temporaryFolder(), "data");
	const keychain = makeKeychain();
	const path = [keychain.bin, process.env.PATH].join(delimiter);
	refuseRealKeychain(path, keychain);
	vi.stubEnv("PATH", path);
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});

	const signInAs = (say: (line: string) => void, signal: AbortSignal, address: string) =>
		signIn({
			directory,
			address,
			findKeychain: () => findKeychain(() => {}, "darwin"),
			say,
			now: Date.now,
			wait: async () => {},
			signal,
		});
	const quiet = new AbortController().signal;

	async function run({
		folder = checkout.folder,
		answers,
		thinkingMs = 0,
		address = service.origin,
		signal = quiet,
		findPulls = async (_address, commit) =>
			[...pulls].flatMap(([number, pull]) => (pull.head === commit ? [number] : [])),
		...given
	}: RunOptions = {}): Promise<Run> {
		const lines: Array<string> = [];
		const questions: Array<string> = [];
		const say = (line: string) => void lines.push(line);
		const repository = await openRepository(folder);
		const options = { head: "HEAD", ...given };
		const described = await describeReview(repository, options);
		const sharing = await shareReview(repository, described, options, {
			directory,
			address,
			findKeychain: () => findKeychain(() => {}, "darwin"),
			signIn: () => signInAs(say, signal, address),
			questions:
				answers &&
				person(
					answers,
					(question) => {
						lines.push(question);
						questions.push(question);
					},
					thinkingMs,
				),
			findPulls,
			say,
			report: (error) => say(String(error)),
			signal,
		});
		return { sharing, described, lines, questions, output: () => lines.join("\n") };
	}

	/** The review of a run as the command opens it, under this machine's own IDs. */
	async function reviewOf({ described }: Pick<Run, "described">): Promise<LocalReview> {
		const manifest: SnapshotManifest = await finished(await draftOf(checkout, base, head));
		return {
			reviewId: described.reviewId,
			manifest,
			behaviorChanges: [],
			evidence: [],
			patterns: [],
		};
	}

	/** Opens a run's review, as the command does after the analysis, without its first sync. */
	async function open(done: Run, given?: LocalReview) {
		const review = given ?? (await reviewOf(done));
		const { store } = await openCurrentStore(directory, () => {});
		onTestFinished(() => store.close());
		const { sharing, lines } = done;
		const loop: SyncLoop | undefined =
			"service" in sharing
				? await shareOpened(
						sharing,
						{ ...review, patterns: [] },
						store,
						{
							directory,
							say: (line) => void lines.push(line),
							report: (error) => void lines.push(String(error)),
						},
						{ areMarksRuledOn: true },
					)
				: undefined;
		return { review, store, loop };
	}

	return {
		checkout,
		base,
		head,
		older,
		commit,
		pulls,
		hosted,
		service,
		directory,
		keychain,
		run,
		reviewOf,
		open,
		/** Signs somebody in, as `mergemap sign-in` does. */
		async signIn(who: Person = ada) {
			service.approveAll(who);
			await signInAs(() => {}, quiet, service.origin);
		},
		/** What of a review the service got, by the last part of each path. */
		sentOf: () =>
			hosted.requests
				.map(({ path: asked }) => asked.split("/").at(-1) ?? "")
				.filter(
					(name) => ["runs", "complete", "events"].includes(name) || name.startsWith("sha256"),
				),
	};
}
export type SetUp = Awaited<ReturnType<typeof setUp>>;

/** The answers of a first run that signs in, creates a project and says yes. */
export const firstRun: Answers = [true, "Widgets", true];
