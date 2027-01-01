import type {
	BehaviorChange,
	CheckRun,
	Commit,
	Evidence,
	FilePatch,
	Pattern,
	PullRequest,
	ReviewEvent,
	ReviewEventRequest,
	ReviewMark,
	ReviewPath,
	SnapshotManifest,
} from "@mergemap/contracts";
import type { HeldEarlier, MarkStore, SourceProvider } from "@mergemap/review";
import type { Context } from "hono";

import type { EventsAnswer } from "./answers";

/** What a review is under on a service that many workspaces share. */
export interface ReviewBinding {
	workspaceId: string;
	projectId: string;
	/** The workspace's data policy, by its name. A reader that doesn't know it takes the strictest. */
	policy: string;
}

/** How a review's files compare with the provider's own list. The totals are the provider's. */
export type ProviderCheck =
	| { kind: "complete"; files: number; added: number; removed: number }
	| { kind: "incomplete"; files: number; added: number; removed: number; missing: number }
	| { kind: "unchecked"; reason: "other-commits" | "too-large" | "unavailable" };

/**
 * What is asked of a review in place of its latest comparison, by the IDs of comparisons it had.
 * Nothing in either field asks for the latest one.
 */
export interface AskedComparison {
	/** The one to open. Unset, it's the latest. */
	comparisonId?: string;
	/** The one whose head takes the place of the opened one's base. */
	since?: string;
}

/**
 * One comparison a review had. What isn't known of an unreadable one is left out. One with a `head`
 * can still be asked for as `since`, which needs only that commit, and not what was saved.
 */
export type KnownComparison =
	| { kind: "readable"; comparisonId: string; base: string; head: string }
	| { kind: "unreadable"; comparisonId?: string; base?: string; head?: string };

/** Which comparisons a review had, and which one an answer is of. */
export interface ComparisonHistory {
	/** Oldest first. The last one is the latest. */
	comparisons: Array<KnownComparison>;
	/** The comparison of the viewer's own last review. Unset when they have none. */
	reviewedId?: string;
	/** What this answer shows, by comparison ID. */
	opened: { comparisonId: string; since?: string };
	/**
	 * The file of the latest comparison that is the same one, by each file's ID here. A file that has
	 * none is left out. Unset when the latest comparison is open.
	 */
	inLatest?: Record<string, string>;
}

/**
 * A comparison that the review had and the host can't read any more. The routes answer that it's
 * unavailable.
 */
export class UnreadableComparisonError extends Error {
	override readonly name = "UnreadableComparisonError";
}

/** What a reader shows of a review, apart from what reviewers did on it. */
export interface ReviewContent {
	/** The snapshot of the comparison that was asked for, which is the review's current one or not. */
	manifest: SnapshotManifest;
	/** Only on a host that keeps the comparisons a review had. */
	history?: ComparisonHistory;
	/** Only on a service with workspaces. A review on the reviewer's own machine has none. */
	binding?: ReviewBinding;
	/** Only on a service that compares a pull request's files with the provider's list. */
	providerCheck?: ProviderCheck;
	/**
	 * The full commit the pull request is on, when that isn't the head of the review's latest
	 * comparison. Unset when it is, and on a host that can't tell.
	 */
	newerHead?: string;
	title?: string;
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

/** A review as one viewer may see it, all of it read at one moment. */
export interface HeldReview extends ReviewContent {
	/** The viewer's own marks on the comparison of `manifest`, active or not. */
	marks: Array<ReviewMark>;
	/** Every reviewer's events on the review, in the order that counts. */
	events: Array<ReviewEvent>;
}

/** A snapshot, and the text of the blobs its manifest names. */
export interface HeldSnapshot extends SourceProvider {
	manifest: SnapshotManifest;
	/** The patch saved for a changed file, or nothing when it's lost or never had one. */
	patch(fileId: string): Promise<FilePatch | undefined>;
}

/** One review inside a transaction, as no other writer can change it meanwhile. */
export interface ReviewTransaction {
	/** The review's current snapshot. */
	snapshotId: string;
	manifest: SnapshotManifest;
	/**
	 * The snapshot's groups of files with the same edit, as `HeldReview` has them. A host that gives
	 * none refuses to mark a group.
	 */
	patterns?: Array<Pattern>;
	/** Reads and writes marks as a part of this transaction. */
	marks: MarkStore;
	/** Every reviewer's events on the review, in the order that counts. */
	events: Array<ReviewEvent>;
	/** The viewer's event with an operation ID, on this review or another one. */
	eventOf(operationId: string): Promise<ReviewEvent | undefined>;
	/** Adds an event, and gives it the sequence after the review's last one. */
	append(event: Omit<ReviewEvent, "sequence">): Promise<ReviewEvent>;
}

/**
 * What the routes ask of the program that serves them: who is calling, and where reviews are kept.
 * A host passes the cases in `host-cases.ts`.
 *
 * Reading a saved snapshot of another major version of the contract throws the contract's
 * `IncompatibleSchemaVersionError`, which the routes answer, as they do an
 * `UnreadableComparisonError`. An error with a `getResponse`, like
 * Hono's `HTTPException`, is the host's own refusal, and its response is the answer. Any other
 * error is a failure.
 */
export interface ReviewHost<V extends { id: string }> {
	/** Who is calling, or nothing with no session. The viewer's `id` is the actor of what they do. */
	viewer(context: Context): Promise<V | undefined>;
	/**
	 * Nothing for an unknown review and for one the viewer may not see, as in each call below. Nothing
	 * either for a comparison the review never had. A host that keeps no history ignores what is asked
	 * and gives the latest, and its answer has no `history` to say otherwise.
	 */
	review(viewer: V, reviewId: string, asked?: AskedComparison): Promise<HeldReview | undefined>;
	/**
	 * The events after a sequence, and the highest one of the review, or 0. The routes read a review
	 * that someone follows through it, so it needs nothing else of the review.
	 */
	events(viewer: V, reviewId: string, after: number): Promise<EventsAnswer | undefined>;
	/**
	 * A snapshot read through a review. Nothing for one that the review never had, or that isn't of
	 * the comparison that was asked for.
	 */
	snapshot(
		viewer: V,
		reviewId: string,
		snapshotId: string,
		asked?: AskedComparison,
	): Promise<HeldSnapshot | undefined>;
	/**
	 * What the review had before its latest comparison, and what was done there, for the routes to
	 * work out. Its `text` gives a blob only when the manifest of that comparison names it. Nothing as
	 * `review` gives nothing. A host without it answers the route as it does an unknown review, and a
	 * page then says nothing of earlier work.
	 */
	earlier?(viewer: V, reviewId: string): Promise<HeldEarlier | undefined>;
	/**
	 * Runs `work` so that all of it lands or none does, with one writer at a time on a review.
	 * Gives nothing, and runs nothing, for a review that `review` gives nothing for.
	 *
	 * @param request What the transaction is for, so a host reads only what that needs. Nothing for
	 * a body that isn't a request, which `work` refuses. It's as it was sent, so it may have fields
	 * that the contract doesn't name.
	 */
	transaction<T>(
		viewer: V,
		reviewId: string,
		work: (held: ReviewTransaction) => Promise<T>,
		request?: ReviewEventRequest,
	): Promise<T | undefined>;
	/** Takes an unexpected error, for a log. The caller of the API never sees it. */
	report(error: unknown): void;
}
