import type { GitRepository, PinnedRevisions } from "@mergemap/git";
import type { LocalStore } from "@mergemap/sqlite";
import {
	bindRepository,
	connectSync,
	createProject,
	isPinned,
	isWider,
	listProjects,
	pinPullRequest,
	previewSync,
	stricterPolicy,
	SyncServiceError,
} from "@mergemap/sync";
import type { DataPolicy, LocalReview, Pinned, SyncService } from "@mergemap/sync";

import { readBinding, saveBinding } from "./bindings";
import type { Binding, BindingScope, SavedPull } from "./bindings";
import { choosePull, chooseProject, NotSharedError } from "./destination";
import type { Questions } from "./destination";
import { aborted } from "./ending";
import { gitHubRepositoryOf } from "./identity";
import type { GitHubRepository } from "./identity";
import type { Keychain } from "./keychain";
import { LOCAL } from "./local-host";
import type { Options } from "./options";
import { shortCommit } from "./revisions";
import type { DescribedReview } from "./revisions";
import { connect, readAddress, ServiceError } from "./service";
import { readSession } from "./session";
import type { Session } from "./session";
import {
	because,
	destinationLines,
	earlierWorkLines,
	heldPolicy,
	inLine,
	keptPolicy,
	policyNeedsYes,
	policySummary,
	previewLines,
	shareQuestion,
	sharingLine,
	staysHere,
	waitsFor,
	widerLine,
	widerQuestion,
	withheldHeading,
	withheldPath,
	withheldUnsaved,
} from "./share-words";
import type { Destination } from "./share-words";
import { syncLoop } from "./sync-loop";
import type { SyncLoop, SyncLoopOptions } from "./sync-loop";
import { withheldLines, writeWithheld } from "./withheld-list";

/** How long a request may take before the wait needs a reason. */
const QUIET_WAIT_MS = 1000;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
/** The policy that holds nothing back, so the other one of two always holds. */
const NO_LIMIT: DataPolicy = "full-analysis";

/** What sharing needs from outside, for a test to stand in for. */
export interface ShareTools {
	/** The folder with the command's data. */
	directory: string;
	/** `MERGEMAP_SERVICE`, as it was given. */
	address: string | undefined;
	findKeychain(): Promise<Keychain>;
	/** Signs a person in, and gives the exit code of a sign-in. */
	signIn(): Promise<number>;
	/** Nothing with no terminal to ask in. */
	questions?: Questions;
	/** The pull requests at a commit, or nothing when the remote can't be asked. */
	findPulls(address: string, commit: string): Promise<Array<number> | undefined>;
	say(line: string): void;
	/** Takes an unexpected error. */
	report(error: unknown): void;
	/** Aborted by Ctrl+C. */
	signal: AbortSignal;
}

/** Where a run sends its review, once its reviewer has agreed to it. */
export interface Sharing {
	service: SyncService;
	session: Session;
	pull: { projectId: string; projectRepositoryId: string; pullNumber: number };
	/** Nothing while the service can't be reached. */
	pinned?: Pinned;
	/** The pull request's commits, as pinned now or before. Nothing when it never was on this head. */
	revisions?: PinnedRevisions;
	/** Keeps a pin that came after the review opened, for a later run that can't reach the service. */
	remember?(pinned: Pinned): void;
	/** The widest policy the reviewer agreed to. */
	policy: DataPolicy;
}

/** A run that keeps its review on this machine. */
export interface NotSharing {
	signInNeeded: boolean;
}

type ShareOptions = Pick<Options, "target" | "base" | "pull" | "policy">;

/** The credential has ended, so nothing goes on before a new sign-in. */
class CredentialEndedError extends Error {
	override readonly name = "CredentialEndedError";
}

/** Only a new sign-in would share the review. */
class SignInNeededError extends NotSharedError {}

/** The service can't be reached, or can't answer right now. */
class UnreachableError extends NotSharedError {}

/** What one try with one credential works on. */
interface Access {
	service: SyncService;
	origin: string;
	session: Session;
	credential: string;
}

/**
 * Settles whether this run shares its review, and with whom: it signs in, finds the pull request,
 * picks the project, pins the pull request and asks once. A saved binding answers all but the pin.
 * Nothing of the review is sent before a yes.
 *
 * A problem with any of it is one sentence, and the review stays local. Only Ctrl+C throws.
 */
export async function shareReview(
	repository: GitRepository,
	review: DescribedReview,
	options: ShareOptions,
	tools: ShareTools,
): Promise<Sharing | NotSharing> {
	try {
		return await share(repository, review, options, tools);
	} catch (error) {
		if (tools.signal.aborted) {
			throw error;
		}
		if (error instanceof NotSharedError) {
			tools.say(`${error.message} ${staysHere}`);
		} else {
			tools.report(error);
			tools.say(staysHere);
		}
		return { signInNeeded: error instanceof SignInNeededError };
	}
}

async function share(
	repository: GitRepository,
	review: DescribedReview,
	options: ShareOptions,
	tools: ShareTools,
): Promise<Sharing | NotSharing> {
	const { address, directory, questions } = tools;
	if (!address) {
		if (options.pull !== undefined || options.policy !== undefined) {
			throw new NotSharedError(because.noService);
		}
		return { signInNeeded: false };
	}
	let session = readSession(directory);
	if (session === undefined && questions === undefined) {
		return { signInNeeded: true };
	}
	const origin = readAddress(address);
	if (session !== undefined && session.service !== origin) {
		throw new NotSharedError(because.otherService(session.name, session.service, origin));
	}
	const { remote } = review;
	const gitHub = remote && gitHubRepositoryOf(remote.address);
	if (remote === undefined || gitHub === undefined) {
		throw new NotSharedError(because.notOnGitHub);
	}
	session ??= await signInNow("Sign in to share this review?", because.notSignedIn, tools);
	const commonFolder = await repository.commonFolder();
	for (;;) {
		const { accountId, workspaceId } = session;
		const scope = { service: origin, accountId, workspaceId, remote: remote.key };
		const binding = readBinding(directory, commonFolder, scope);
		if (binding === undefined && questions === undefined) {
			throw new NotSharedError(because.noTerminal);
		}
		const credential = await (await tools.findKeychain()).read(session, tools.signal);
		if (credential !== undefined) {
			const service = connectSync({ origin, credential });
			const setup = {
				repository,
				review,
				gitHub,
				options,
				tools,
				access: { service, origin, session, credential },
				read: () => readBinding(directory, commonFolder, scope),
				save: (made: Binding) => saveBinding(directory, commonFolder, made),
			};
			try {
				return binding === undefined ? await confirm(setup, scope) : await resume(setup, binding);
			} catch (error) {
				if (!(error instanceof CredentialEndedError)) {
					throw error;
				}
			}
		}
		const ended = because.signInEnded(session.name);
		if (questions === undefined) {
			throw new SignInNeededError(ended);
		}
		session = await signInNow(
			`Your sign-in as ${session.name} has ended. Sign in again to share this review?`,
			ended,
			tools,
		);
	}
}

/** Offers a sign-in as part of the run, and gives the new session. */
async function signInNow(
	question: string,
	refusal: string,
	{ questions, signIn, signal, directory }: ShareTools,
): Promise<Session> {
	if (!(await questions?.yesNo(question))) {
		throw new SignInNeededError(refusal);
	}
	const code = await signIn();
	signal.throwIfAborted();
	const session = code === 0 ? readSession(directory) : undefined;
	if (session === undefined) {
		throw new SignInNeededError(refusal);
	}
	return session;
}

/** What confirming a destination and going back to one both work on. */
interface Setup {
	repository: GitRepository;
	review: DescribedReview;
	gitHub: GitHubRepository;
	options: ShareOptions;
	tools: ShareTools;
	access: Access;
	/** The binding as it is now, which another run may have changed. */
	read(): Binding | undefined;
	save(binding: Binding): void;
}

/** Says what a call waits for, once it takes long. Ctrl+C ends the wait. */
async function awaited<T>(what: string, call: Promise<T>, tools: ShareTools): Promise<T> {
	const { say, signal } = tools;
	const timer = setTimeout(() => say(`Waiting for ${what}.`), QUIET_WAIT_MS);
	try {
		const result = await Promise.race([call.then((value) => ({ value })), aborted(signal)]);
		if (result === "ended") {
			throw signal.reason;
		}
		return result.value;
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Asks the service, and makes a sentence of its refusal.
 *
 * @param unreachable Why it answers 404 here, which is also its answer for what it can't reach.
 */
async function asked<T>(
	{ access, tools }: Setup,
	call: Promise<T>,
	unreachable: string,
): Promise<T> {
	const { origin } = access;
	try {
		return await awaited(origin, call, tools);
	} catch (error) {
		if (!(error instanceof SyncServiceError)) {
			throw error;
		}
		if (error.signInNeeded) {
			// Either sign-in can have ended: the one here, or the service's own at GitHub.
			await account(access, tools);
			throw new NotSharedError(because.gitHubEnded(origin));
		}
		if (error.isPassing) {
			throw new UnreachableError(because.unreachable(origin));
		}
		throw new NotSharedError(
			error.status === HTTP_NOT_FOUND || error.status === HTTP_FORBIDDEN
				? unreachable
				: because.refused(origin),
		);
	}
}

/** Who the credential is of. Fails when it has ended. */
async function account({ origin, credential }: Access, tools: ShareTools) {
	try {
		return await awaited(origin, connect(origin).account(credential, tools.signal), tools);
	} catch (error) {
		if (!(error instanceof ServiceError)) {
			throw error;
		}
		throw error.failure === "unauthorized"
			? new CredentialEndedError()
			: new UnreachableError(because.unreachable(origin));
	}
}

/** The pull request that has the review's head. */
const findPull = ({ gitHub, review, tools }: Setup): Promise<number> =>
	choosePull(
		gitHub,
		{ commit: review.head, short: shortCommit(review.head) },
		(address, commit) => awaited("GitHub", tools.findPulls(address, commit), tools),
		tools.questions,
	);

/** Refuses a pull request that isn't on the commits this run reviews. */
async function checkPinned(
	{ repository, review, options }: Setup,
	pull: number,
	{ base, head }: Pick<PinnedRevisions, "base" | "head">,
): Promise<void> {
	if (head !== review.head) {
		throw new NotSharedError(because.otherHead(pull, shortCommit(head), shortCommit(review.head)));
	}
	try {
		await repository.resolve(base);
	} catch {
		throw new NotSharedError(because.missingBase(pull, shortCommit(base)));
	}
	if (options.base === undefined && options.target === undefined) {
		return;
	}
	const compared = await repository.compare({
		target: review.target,
		head,
		...(options.base !== undefined && {
			base: { revision: options.base, method: "explicit" as const },
		}),
	});
	const bases = compared.status === "pinned" ? [compared.revisions.base] : compared.candidates;
	if (!bases.includes(base)) {
		throw new NotSharedError(because.otherBase(pull, shortCommit(base)));
	}
}

const revisionsOf = ({ targetTip, base, head, method }: PinnedRevisions): PinnedRevisions => ({
	targetTip,
	base,
	head,
	method,
});

/** What a binding keeps of a pull request, for a run that can't ask the service. */
const savedPull = (
	number: number,
	{ comparison: { targetTip, base, head } }: Pinned,
): SavedPull => ({ number, pinned: { targetTip, base, head } });

/** Everything a first run asks, up to the one yes. */
async function confirm(setup: Setup, scope: BindingScope): Promise<Sharing> {
	const { access, gitHub, options, review, tools } = setup;
	const { say, questions } = tools;
	const { service, session } = access;
	if (questions === undefined) {
		throw new NotSharedError(because.noTerminal);
	}
	const { name, workspaceId, workspaceName } = await account(access, tools);
	// Before the project, so nobody creates one for nothing.
	const pullNumber = options.pull ?? (await findPull(setup));
	const refused = because.refused(access.origin);
	const project = await chooseProject(
		{
			list: () => asked(setup, listProjects(service, workspaceId), refused),
			create: (given) => asked(setup, createProject(service, workspaceId, given), refused),
		},
		workspaceName,
		gitHub,
		questions,
		say,
	);
	const projectRepositoryId = await asked(
		setup,
		bindRepository(service, project.id, gitHub.name),
		because.noRepository(gitHub.name),
	);
	const pull = { projectId: project.id, projectRepositoryId, pullNumber };
	const pinned = await asked(
		setup,
		pinPullRequest(service, pull),
		because.noSuchPull(gitHub.name, pullNumber),
	);
	await checkPinned(setup, pullNumber, pinned.comparison);

	const offered = stricterPolicy(pinned.policy, NO_LIMIT);
	const policy = stricterPolicy(offered, options.policy ?? NO_LIMIT);
	const destination: Destination = {
		account: name,
		workspace: workspaceName,
		project: inLine(project.name),
		repository: gitHub.name,
		pull: pullNumber,
	};
	for (const line of [...destinationLines(destination), ...previewLines(policy)]) {
		say(line);
	}
	if (options.policy !== undefined && isWider(options.policy, offered)) {
		say(heldPolicy(offered));
	}
	if (!(await questions.yesNo(shareQuestion))) {
		throw new NotSharedError(because.declined);
	}
	setup.save({
		...scope,
		projectId: project.id,
		projectName: destination.project,
		workspaceName,
		projectRepositoryId,
		repository: gitHub.name,
		policy,
		offered,
		pulls: { [review.reviewId]: savedPull(pullNumber, pinned) },
	});
	return { service, session, pull, pinned, revisions: revisionsOf(pinned.comparison), policy };
}

/** Pins the pull request of a saved binding, which needs no question unless something changed. */
async function resume(setup: Setup, saved: Binding): Promise<Sharing> {
	const { access, options, review, tools } = setup;
	const { service, session } = access;
	const { projectId, projectRepositoryId, repository } = saved;
	const last = saved.pulls[review.reviewId];
	const known = options.pull ?? last?.number;
	const pin = async (pullNumber: number) => {
		const pull = { projectId, projectRepositoryId, pullNumber };
		const pinned = await asked(
			setup,
			pinPullRequest(service, pull),
			because.noPullOrRepository(repository, pullNumber),
		);
		return { pull, pinned };
	};

	let pullNumber = known ?? (await findPull(setup));
	let found: Awaited<ReturnType<typeof pin>>;
	try {
		found = await pin(pullNumber);
		if (found.pinned.comparison.head !== review.head && known !== undefined && !options.pull) {
			// The branch can have a new pull request since the last run.
			const other = await findPull(setup).catch((error: unknown) => {
				if (error instanceof NotSharedError) {
					return pullNumber;
				}
				throw error;
			});
			if (other !== pullNumber) {
				pullNumber = other;
				found = await pin(pullNumber);
			}
		}
	} catch (error) {
		if (!(error instanceof UnreachableError)) {
			throw error;
		}
		// Without the commits it was on, nobody can say whether this is what the pull request shows.
		const before = last?.number === pullNumber ? last : { number: pullNumber };
		const revisions: PinnedRevisions | undefined =
			before.pinned?.head === review.head ? { ...before.pinned, method: "provider" } : undefined;
		if (revisions !== undefined) {
			await checkPinned(setup, pullNumber, revisions);
		}
		tools.say(waitsFor(access.origin, pullNumber, revisions !== undefined));
		const pull = { projectId, projectRepositoryId, pullNumber };
		// Only a stricter policy needs no word from the service.
		const policy = stricterPolicy(saved.policy, options.policy ?? NO_LIMIT);
		setup.save({ ...saved, policy, pulls: { ...saved.pulls, [review.reviewId]: before } });
		const remember = (late: Pinned) => {
			const now = setup.read();
			if (now !== undefined && late.comparison.head === review.head) {
				const pulls = { ...now.pulls, [review.reviewId]: savedPull(pullNumber, late) };
				setup.save({ ...now, pulls });
			}
		};
		return { service, session, pull, revisions, remember, policy };
	}
	const { pull, pinned } = found;
	await checkPinned(setup, pullNumber, pinned.comparison);
	tools.say(
		sharingLine({
			account: session.name,
			workspace: saved.workspaceName,
			project: saved.projectName,
			repository,
			pull: pullNumber,
		}),
	);
	const agreed = await agreeOnPolicy(setup, saved, stricterPolicy(pinned.policy, NO_LIMIT));
	setup.save({
		...saved,
		...agreed,
		pulls: { ...saved.pulls, [review.reviewId]: savedPull(pullNumber, pinned) },
	});
	const revisions = revisionsOf(pinned.comparison);
	return { service, session, pull, pinned, revisions, policy: agreed.policy };
}

/**
 * The policy a saved binding goes on under. A stricter one that was asked for applies at once, and a
 * wider one only after a yes, whether the reviewer asked for it or the workspace now allows it.
 */
async function agreeOnPolicy(
	{ options, tools }: Setup,
	{ policy, offered }: Binding,
	workspace: DataPolicy,
): Promise<Pick<Binding, "policy" | "offered">> {
	const { questions, say } = tools;
	const wanted = options.policy ?? (isWider(workspace, offered) ? workspace : policy);
	if (options.policy !== undefined && isWider(options.policy, workspace)) {
		say(heldPolicy(workspace));
	}
	if (!isWider(wanted, policy)) {
		return { policy: wanted, offered };
	}
	const wider = stricterPolicy(workspace, wanted);
	if (!isWider(wider, policy)) {
		return { policy, offered };
	}
	if (questions === undefined) {
		say(policyNeedsYes(policy));
		return { policy, offered };
	}
	for (const line of [widerLine(policy), ...previewLines(wider)]) {
		say(line);
	}
	const isAgreed = await questions.yesNo(widerQuestion(wider));
	if (!isAgreed) {
		say(keptPolicy(policy, wider));
	}
	return {
		policy: isAgreed ? wider : policy,
		offered: isWider(workspace, offered) ? workspace : offered,
	};
}

/** Prints what of the review is withheld, and saves the whole list for its owner. */
async function announce(
	{ policy: localPolicy }: Sharing,
	pinned: Pinned,
	review: LocalReview,
	{ directory, say, report }: Pick<ShareTools, "directory" | "say" | "report">,
): Promise<void> {
	const preview = await previewSync({ pinned, localPolicy, review });
	if ("failed" in preview) {
		// Nothing is sent, and the sync says why.
		return;
	}
	const { policy, withheld } = preview;
	const lines = withheldLines(withheld, review);
	say(withheldHeading(policy, withheld.length));
	let path: string | undefined;
	try {
		path = writeWithheld(directory, review.reviewId, lines);
	} catch (error) {
		report(error);
	}
	if (withheld.length === 0) {
		return;
	}
	for (const line of policySummary(withheld)) {
		say(`  ${line}`);
	}
	if (path === undefined) {
		say(withheldUnsaved);
	}
	for (const [index, line] of lines.entries()) {
		if (path === undefined || withheld[index]?.reason !== "policy") {
			say(`  ${line}`);
		}
	}
	if (path !== undefined) {
		say(withheldPath(path));
	}
}

/**
 * Says what of the earlier work goes along, and makes the loop that sends the review. Nothing is
 * sent before the loop starts.
 */
export async function shareOpened(
	sharing: Sharing,
	review: LocalReview,
	{
		pending,
		drafts,
		reviews,
		snapshots,
	}: Pick<LocalStore, "pending" | "drafts" | "reviews" | "snapshots">,
	tools: Pick<ShareTools, "directory" | "say" | "report">,
	{ areMarksRuledOn }: Pick<SyncLoopOptions, "areMarksRuledOn">,
): Promise<SyncLoop> {
	const { reviewId, manifest } = review;
	const { service, session, pull, pinned, revisions, remember, policy } = sharing;
	// A failed analysis opens an earlier review, which can be on other commits.
	const isKnown =
		revisions !== undefined &&
		isPinned(manifest.comparison, { ...manifest.comparison, ...revisions });
	const comparisonId = manifest.comparison.id;
	const { actions } = await pending.list();
	const events = actions.flatMap((action) =>
		action.kind === "event" && action.event.reviewId === reviewId ? [action.event] : [],
	);
	const sent = events.filter((event) => event.comparisonId === comparisonId).length;
	const drafted = await drafts.list({ reviewId, reviewerId: LOCAL, comparisonId });
	for (const line of earlierWorkLines({
		sent,
		isKnown,
		kept: events.length - sent,
		drafts: drafted.length,
	})) {
		tools.say(line);
	}
	return syncLoop({
		service,
		pinned,
		async pin() {
			const late = await pinPullRequest(service, pull);
			remember?.(late);
			return late;
		},
		isKnown,
		localPolicy: policy,
		accountId: session.accountId,
		review,
		pending,
		reviews,
		snapshots,
		areMarksRuledOn,
		events: () => reviews.transaction(reviewId, async (held) => held.events),
		say: tools.say,
		report: tools.report,
		announce: (on) => announce(sharing, on, review, tools),
	});
}
