import type {
	Anchor,
	BehaviorChange,
	CheckRun,
	Commit,
	Evidence,
	FilePatch,
	Pattern,
	PullRequest,
	ReviewPath,
	SnapshotManifest,
} from "@mergemap/contracts";
import type { MarkScope, MarkStore } from "@mergemap/review";
import type { Ref } from "vue";

import type { FileLine } from "./address";

/**
 * One review at one comparison, as a screen reads it: the whole pull request, or one of its
 * commits. The evidence, the behavior changes, the checks and the commits are always the whole
 * pull request's, and each anchor names the comparison it's on.
 */
export interface Review {
	id: string;
	/** Whose saved work this is: the marks and notes of one reviewer, on this comparison. */
	scope: MarkScope;
	manifest: SnapshotManifest;
	/** The whole pull request's manifest, which is `manifest` itself unless a commit is open. */
	full: SnapshotManifest;
	pullRequest?: PullRequest;
	checks: Array<CheckRun>;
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

/** Where a reviewer's notes are kept. */
export interface NoteStore {
	read(scope: MarkScope): Promise<Notes>;
	/** Changes the notes as they are now, and returns them. No other change runs in between. */
	update(scope: MarkScope, change: (notes: Notes) => Notes): Promise<Notes>;
}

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
	readonly marks: MarkStore;
	readonly notes: NoteStore;
	/** False once this browser refused to read or write saved work. */
	readonly saving: Readonly<Ref<boolean>>;
}

/** A review or a part of one that the provider doesn't have. */
export class NotFoundError extends Error {
	override readonly name = "NotFoundError";
}
