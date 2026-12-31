import type {
	Anchor,
	BehaviorChange,
	CheckRun,
	Commit,
	Evidence,
	FilePatch,
	Pattern,
	PullRequest,
	ReviewMark,
	ReviewPath,
	SnapshotManifest,
} from "@mergemap/contracts";
import type { BatchResult, MarkScope } from "@mergemap/review";
import type { Ref } from "vue";

import type { FileLine } from "./address";

/**
 * One review at one comparison, as a screen reads it: the whole pull request, or one of its
 * commits. The evidence, the behavior changes, the checks and the commits are always the whole
 * pull request's, and each anchor names the comparison it's on.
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
	evidence: Array<Evidence>;
	behaviorChanges: Array<BehaviorChange>;
	patterns: Array<Pattern>;
	paths: Array<ReviewPath>;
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
	/** The findings the reviewer resolved, which only the whole pull request's notes hold. */
	resolvedFindings?: Array<{ evidenceId: string; at: string }>;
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
	): Promise<{ result: BatchResult; marks: Array<ReviewMark> }>;
	/** Takes off the marks one batch made, and gives how many. */
	undoGroup(
		review: Review,
		batchId: string,
	): Promise<{ removed: number; marks: Array<ReviewMark> }>;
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

/** Where a comment goes: a line of a file, or the whole file. */
export interface Spot {
	fileId: string;
	line?: FileLine;
}

/** An anchor to write at, or a spot whose anchor is still asked for, as a part of the write. */
export type Place = Anchor | (Spot & { anchor: Promise<Anchor> });

/** What a run of the `mergemap` command times: the map is drawn, or the open file's diff shows. */
export type Milestone = "map" | "patch";

/** Where the app reads its reviews from, and keeps the reviewer's work. */
export interface ReviewProvider {
	/**
	 * Opens a review at a comparison, which is a commit's own or the whole pull request's. With no
	 * comparison ID, it's the whole pull request's.
	 *
	 * @throws NotFoundError naming the review or the comparison. Any other error is a failure.
	 */
	open(reviewId: string, comparisonId?: string): Promise<Review>;
	/**
	 * The diff of one changed file.
	 *
	 * @throws NotFoundError for a file the review doesn't change. Any other error is a failure.
	 */
	patch(review: Review, fileId: string): Promise<FilePatch>;
	/**
	 * An anchor on a line, or on the whole file with no line.
	 *
	 * @throws NotFoundError for a file the review doesn't have, or a line its text doesn't have.
	 */
	anchor(review: Review, fileId: string, line?: FileLine): Promise<Anchor>;
	readonly work: ReviewWork;
	/** Where work is saved, as the end of a sentence. */
	readonly savedWhere: "in this browser" | "on this machine";
	/** Why work isn't being saved, in a sentence or more. Nothing while it is. */
	readonly problem: Readonly<Ref<string | undefined>>;
	/** What the reviewer has to know about this run, each a sentence. */
	readonly notices: Readonly<Ref<Array<string>>>;
	/** The review to start with, and what to call it. */
	readonly start: Readonly<Ref<{ reviewId: string; label: string } | undefined>>;
	/** Takes what the page has just shown for the first time, or again. */
	reached(milestone: Milestone): void;
}

/** An action that wasn't saved. Its message is what the page says about it. */
export class NotSavedError extends Error {
	override readonly name = "NotSavedError";
}

/** A review or a part of one that the provider doesn't have. */
export class NotFoundError extends Error {
	override readonly name = "NotFoundError";
}
