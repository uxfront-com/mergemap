import type { ComparisonHistory, ProviderCheck } from "@mergemap/api";
import type {
	Anchor,
	BehaviorChange,
	CheckRun,
	Commit,
	Evidence,
	FilePatch,
	Pattern,
	PullRequest,
	ReviewAction,
	ReviewMark,
	ReviewPath,
	SnapshotManifest,
} from "@mergemap/contracts";
import type {
	BatchResult,
	EarlierWork,
	FileLines,
	LineRange,
	MarkScope,
	RouteGap,
} from "@mergemap/review";
import type { Ref } from "vue";

import type { FileLine } from "./address";

/**
 * One review at one comparison, as a screen reads it: the whole pull request as it is or as it was
 * before, the changes since an earlier comparison, or one commit. The evidence, the behavior
 * changes, the checks and the commits are always the whole pull request's, and each anchor names
 * the comparison it's on.
 */
export interface Review {
	id: string;
	/** What the review goes by, when that isn't its ID. */
	title?: string;
	/** Whose saved work this is: the marks and notes of one reviewer, on this comparison. */
	scope: MarkScope;
	manifest: SnapshotManifest;
	/** The whole pull request's manifest, which is `manifest` itself unless a commit is open. */
	full: SnapshotManifest;
	pullRequest?: PullRequest;
	/** Every check that ran, or `null` when nobody could read them, which isn't that none ran. */
	checks: Array<CheckRun> | null;
	/** From the first to the last, or `null` when there's only the combined patch. */
	commits: Array<Commit> | null;
	/**
	 * The comparisons the review had, and which of them is open. Unset when the provider keeps none.
	 */
	history?: ComparisonHistory;
	/** Whether each commit opens as a comparison of its own. */
	opensCommits: boolean;
	/** How the files compare with GitHub's own list, when the service has compared them or tried. */
	providerCheck?: ProviderCheck;
	/** The commit the pull request is on, when the review's latest comparison isn't of it. */
	newerHead?: string;
	/** The files whose name was withheld before the review was sent, by their IDs. */
	withheld?: ReadonlySet<string>;
	evidence: Array<Evidence>;
	behaviorChanges: Array<BehaviorChange>;
	patterns: Array<Pattern>;
	paths: Array<ReviewPath>;
	/** What each route can't say for sure, by the route's ID. */
	gaps?: ReadonlyMap<string, Array<RouteGap>>;
	/** The routes prepared for a recorded sample review, by their IDs. */
	teaching?: ReadonlySet<string>;
}

/** What a reviewer wrote on one comparison: comments, comments not sent yet, and the decision. */
export interface Notes {
	comments: Array<{ id: string; anchor: Anchor; body: string; at: string }>;
	drafts: Array<{ anchor: Anchor; body: string }>;
	decision?: {
		kind: "approve" | "comment" | "request-changes";
		body: string;
		comparisonId: string;
		/** The revision the decision was made on. */
		head: string;
		at: string;
	};
	/**
	 * The findings the reviewer resolved, which only the whole pull request's notes hold. The review
	 * API doesn't say when.
	 */
	resolvedFindings?: Array<{ evidenceId: string; at?: string }>;
}

/** What a reviewer did on one comparison. */
export interface SavedWork {
	/** Every mark, active or not. */
	marks: Array<ReviewMark>;
	notes: Notes;
}

/**
 * Saves what a reviewer does, one action at a time, on the comparison a review is open at. Each
 * action gives the marks or the notes as they are once it's saved.
 *
 * @throws NotSavedError from an action that wasn't saved. `problem` of the provider then says why.
 */
export interface ReviewWork {
	/** The work on the open comparison, or on another one of the same review. */
	read(review: Review, comparisonId?: string): Promise<SavedWork>;
	/** Marks a file as reviewed, by hand. The digest is of the behavior the reviewer saw with it. */
	mark(review: Review, fileId: string, contextDigest: string): Promise<Array<ReviewMark>>;
	/** Takes a file's mark off, whoever or whatever made it. */
	unmark(review: Review, fileId: string): Promise<Array<ReviewMark>>;
	/** Marks the files of a group, if the group is still the one the reviewer was shown. */
	markGroup(
		review: Review,
		shown: Pattern,
	): Promise<{ result: GroupMarked; marks: Array<ReviewMark> }>;
	/** Takes off the marks one batch made, and gives how many. */
	undoGroup(
		review: Review,
		batchId: string,
	): Promise<{ result: GroupUndone; marks: Array<ReviewMark> }>;
	/** Keeps an unsent comment of its place. An empty one is no draft. */
	keepDraft(review: Review, anchor: Place, body: string): Promise<Notes>;
	/** Adds a comment, which takes the place of its draft. */
	addComment(review: Review, anchor: Place, body: string): Promise<Notes>;
	removeComment(review: Review, id: string): Promise<Notes>;
	/** Puts back a comment that was removed. */
	restoreComment(review: Review, comment: Notes["comments"][number]): Promise<Notes>;
	decide(
		review: Review,
		kind: NonNullable<Notes["decision"]>["kind"],
		body: string,
	): Promise<Notes>;
	/** Resolves a finding, or opens it again. Gives the notes of the whole pull request. */
	setResolved(review: Review, evidenceId: string, isResolved: boolean): Promise<Notes>;
}

/** What marking a group did, or why it marked nothing. */
export type GroupMarked =
	| {
			ok: true;
			inserted: Array<ReviewMark>;
			/** What to call it by. */
			batchId: string;
			/** Whether the service still has to take it, so it isn't done yet. */
			isSending: boolean;
	  }
	| Extract<BatchResult, { ok: false }>;

/** What undoing a batch did. It did nothing when the review has moved on from what was shown. */
export type GroupUndone = { ok: true; removed: number; isSending: boolean } | { ok: false };

/** Where a comment goes: a line of a file, or the whole file. */
export interface Spot {
	fileId: string;
	line?: FileLine;
}

/** An anchor to write at, or a spot whose anchor is still asked for, as a part of the write. */
export type Place = Anchor | (Spot & { anchor: Promise<Anchor> });

/** What a run of the `mergemap` command times: the map is drawn, or the open file's diff shows. */
export type Milestone = "map" | "patch";

/** Where something a reviewer did stands. Only an acknowledgment of the service makes it synced. */
export type SyncState = "pending" | "synced" | "restricted" | "failed";

/** One thing that isn't synced. */
export interface SyncItem {
	id: string;
	about:
		| { kind: "report" }
		| { kind: "action"; action: ReviewAction }
		/** Something the provider can't name. */
		| { kind: "unknown" };
	state: Exclude<SyncState, "synced">;
	/** Why it's restricted or failed, in a sentence. */
	reason?: string;
	/** Whether it's on another revision than the open one, so no other place on the page shows it. */
	isElsewhere: boolean;
	/** Whether it's a decision that a later one on the same revision took the place of. */
	isReplaced?: boolean;
	/** Whether it marked a group that has changed since, so the same mark can never be taken. */
	isGroupChanged?: boolean;
	canRetry: boolean;
	canDiscard: boolean;
}

/** An unsent comment on another revision than the open one. */
export interface OldDraft {
	id: string;
	spot: Spot;
	/** Its file's path there, when that's known. The open review may not have the file. */
	path?: string;
	body: string;
}

/** How the open review's work gets to the service. */
export interface ReviewSync {
	/** What isn't synced, oldest first. Nothing at all while this review isn't shared. */
	readonly items: Readonly<Ref<Array<SyncItem> | undefined>>;
	/** Whether everything waits for a sign-in. */
	readonly signInNeeded: Readonly<Ref<boolean>>;
	/** Whether the review has gone on to a newer snapshot than the open one. */
	readonly isBehind?: Readonly<Ref<boolean>>;
	/** Whether that one can be opened from here. Unset when it always can. */
	readonly opensNewest?: Readonly<Ref<boolean>>;
	/** Unsent comments on other revisions, which no editor of the open one shows. */
	readonly oldDrafts?: Readonly<Ref<Array<OldDraft>>>;
	/** Sends a failed action again, under the rules of now. Unset when no item can be. */
	retry?(id: string): Promise<void>;
	/** Deletes something that wasn't sent, with its text. Unset when no item can be. */
	discard?(id: string): Promise<void>;
}

/** The start of a sign-in, and the way back from it. */
export interface SignIn {
	/** Keeps the address to come back to. One that isn't a review's is dropped. */
	remember(address: string): void;
	/**
	 * Leaves the page for GitHub's.
	 *
	 * @throws Error whose message is for the page.
	 */
	start(): Promise<void>;
	/** Where to go on to after a sign-in that this tab started, once. */
	arrive(error: string | undefined): string | undefined;
}

/** Who is signed in, and what this browser keeps for them. */
export interface Account {
	/** Nothing until it's known, and `null` with no session. */
	readonly viewer: Readonly<Ref<{ id: string; name: string } | null | undefined>>;
	readonly signIn: SignIn;
	/** How much this browser holds that the service doesn't have, by review. Drafts count too. */
	unsent(): Promise<Array<{ reviewId: string; count: number }>>;
	/**
	 * Signs out, and then deletes everything this browser keeps for the account.
	 *
	 * @throws Error whose message is for the page. Nothing was deleted, unless it says otherwise.
	 */
	signOut(): Promise<void>;
}

/** Where the app reads its reviews from, and keeps the reviewer's work. */
export interface ReviewProvider {
	/**
	 * Opens a review at a comparison, which is a commit's own or the whole pull request's. With no
	 * comparison ID, it's the whole pull request's.
	 *
	 * @param since An earlier comparison, to open only the changes from its head on.
	 * @throws NotFoundError naming the review or the comparison, or SignInNeededError. Any other error
	 * is a failure.
	 */
	open(reviewId: string, comparisonId?: string, since?: string): Promise<Review>;
	/**
	 * What the viewer did on the comparisons before the open review's latest one, as it is on that one.
	 * Unset where nothing is known of it, and it gives nothing for a service that doesn't say.
	 *
	 * @throws SignInNeededError. Any other error is a failure.
	 */
	earlier?(review: Review): Promise<EarlierWork | undefined>;
	/**
	 * The diff of one changed file.
	 *
	 * @param signal Ends the request when its diff is no longer needed. The call then rejects.
	 * @throws NotFoundError for a file the review doesn't change, or RestrictedError for one the viewer
	 * may not read. Any other error is a failure.
	 */
	patch(review: Review, fileId: string, signal?: AbortSignal): Promise<FilePatch>;
	/**
	 * An anchor on a line, or on the whole file with no line.
	 *
	 * @throws NotFoundError for a file the review doesn't have, or a line its text doesn't have.
	 */
	anchor(review: Review, fileId: string, line?: FileLine): Promise<Anchor>;
	/**
	 * The text of some lines of a file, which can be one the review leaves as it is. A long range gives
	 * its first `MAX_LINES` lines.
	 *
	 * @throws NotFoundError for a line the file doesn't have, NoTextError for a file whose text the
	 * review doesn't have, or RestrictedError for one the viewer may not read. Any other error is a
	 * failure.
	 */
	lines(review: Review, fileId: string, range: LineRange): Promise<FileLines>;
	readonly work: ReviewWork;
	/** Whether the files of a pattern can be marked at once. Not before the service has said so. */
	readonly marksGroups: Readonly<Ref<boolean>>;
	/** Whether a finding can be resolved. */
	readonly resolvesFindings: boolean;
	/** Where work is saved, as the end of a sentence. */
	readonly savedWhere: "in this browser" | "on this machine";
	/** Why work isn't being saved, in a sentence or more. Nothing while it is. */
	readonly problem: Readonly<Ref<string | undefined>>;
	/** What the reviewer has to know about this run, each a sentence. */
	readonly notices: Readonly<Ref<Array<string>>>;
	/**
	 * Each citation of a behavior description that has no link, in a sentence with its reason. Unset
	 * when the provider can't tell.
	 */
	readonly citationProblems?: Readonly<Ref<Array<string>>>;
	/** The review to start with, and what to call it. */
	readonly start: Readonly<Ref<{ reviewId: string; label: string } | undefined>>;
	/** Takes what the page has just shown for the first time, or again. */
	reached(milestone: Milestone): void;
	/** Unset when nothing is sent anywhere. */
	readonly sync?: ReviewSync;
	/** Unset when there's no account to sign in to. */
	readonly account?: Account;
	/** The open review the viewer lost, and why. Everything read of it has to go. */
	readonly lost?: Readonly<Ref<{ reviewId: string; message: string } | undefined>>;
}

/** An action that wasn't saved. Its message is what the page says about it. */
export class NotSavedError extends Error {
	override readonly name = "NotSavedError";
}

/** A review or a part of one that the provider doesn't have. */
export class NotFoundError extends Error {
	override readonly name: string = "NotFoundError";
}

/** An address of a revision that isn't the review's current one, which can still be opened. */
export class OtherRevisionError extends NotFoundError {
	override readonly name = "OtherRevisionError";
}

/** A part of a review that the viewer may not read. Its message says so. */
export class RestrictedError extends Error {
	override readonly name = "RestrictedError";
}

/** A file whose text the review doesn't have. */
export class NoTextError extends Error {
	override readonly name = "NoTextError";
}

/** Nobody is signed in, or the session has ended. */
export class SignInNeededError extends Error {
	override readonly name = "SignInNeededError";
}
