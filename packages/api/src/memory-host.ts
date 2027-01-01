import { readSnapshotManifest } from "@mergemap/contracts";
import type { Pattern, ReviewEvent, ReviewMark, SnapshotManifest } from "@mergemap/contracts";
import type { MarkScope, MarkStore } from "@mergemap/review";

import type { ReviewBinding, ReviewHost, ReviewTransaction } from "./host";
import type { MadeUpReview } from "./made-up-review";

/** One of the two users of the made-up host. A request names its user in the `x-user` header. */
export interface MemoryUser {
	id: "user_1" | "user_2";
}

const users: Array<MemoryUser> = [{ id: "user_1" }, { id: "user_2" }];

/** What a request needs to be a user's own. */
export const headersOf = (id: MemoryUser["id"]) => ({ "x-user": id });

/** What a host in memory starts with. */
export interface MemoryReview extends Omit<MadeUpReview, "manifest"> {
	/** Read as a saved document is, so it may be one of another version of the contract. */
	manifest: { snapshotId: string };
	/** What the review is under, for a host that stands for a shared service. */
	binding?: ReviewBinding;
	/** The groups of files with the same edit. None, by default. */
	patterns?: Array<Pattern>;
	/** Who may see the review. Everyone, by default. */
	viewerIds?: Array<MemoryUser["id"]>;
}

const isIn = (scope: MarkScope, mark: ReviewMark): boolean =>
	mark.reviewId === scope.reviewId &&
	mark.reviewerId === scope.reviewerId &&
	mark.comparisonId === scope.comparisonId;

/** The groups a review has on the comparison its manifest is of. */
const patternsOn = ({ patterns = [] }: MemoryReview, { comparison }: SnapshotManifest) =>
	patterns.filter(({ comparisonId }) => comparisonId === comparison.id);

const eventsOn = (events: Array<ReviewEvent>, reviewId: string) =>
	events.filter((event) => event.reviewId === reviewId);

/** A mark store over a list, which it changes in place. The transaction around it does the rest. */
const markStoreOn = (marks: Array<ReviewMark>): MarkStore => ({
	transaction: (scope, work) =>
		work({
			list: async () => marks.filter((mark) => isIn(scope, mark)),
			put: async (given) => {
				for (const mark of given) {
					const place = marks.findIndex((held) => isIn(mark, held) && held.fileId === mark.fileId);
					marks.splice(place === -1 ? marks.length : place, 1, mark);
				}
			},
		}),
});

/**
 * A host in memory with two users, for tests: it keeps marks and events until it's dropped.
 *
 * @example
 * const host = memoryHost([await madeUpReview()]);
 * const app = new Hono().route("/api/v1", reviewRoutes(host));
 * await app.request("/api/v1/reviews/rev_1", { headers: headersOf("user_1") });
 */
export function memoryHost(reviews: Array<MemoryReview>): ReviewHost<MemoryUser> & {
	/** Every error the routes reported. */
	reported: Array<unknown>;
	/** Makes another snapshot the review's current one. The ones before stay readable. */
	move(reviewId: string, manifest: MemoryReview["manifest"]): void;
} {
	const held = new Map(
		reviews.map((review) => [
			review.reviewId,
			{ ...review, snapshots: new Map([[review.manifest.snapshotId, review.manifest]]) },
		]),
	);
	let marks: Array<ReviewMark> = [];
	let events: Array<ReviewEvent> = [];
	const reported: Array<unknown> = [];
	/** Every transaction waits for the one before, whether that one landed or not. */
	let last: Promise<unknown> = Promise.resolve();

	const seenBy = (viewer: MemoryUser, reviewId: string) => {
		const review = held.get(reviewId);
		return review?.viewerIds?.includes(viewer.id) === false ? undefined : review;
	};

	return {
		reported,
		report: (error) => void reported.push(error),
		viewer: async (context) => users.find(({ id }) => id === context.req.header("x-user")),
		move(reviewId, manifest) {
			const review = held.get(reviewId);
			if (review === undefined) {
				throw new Error(`The host holds no review ${reviewId}.`);
			}
			review.snapshots.set(manifest.snapshotId, manifest);
			review.manifest = manifest;
		},
		async review(viewer, reviewId) {
			const review = seenBy(viewer, reviewId);
			if (review === undefined) {
				return undefined;
			}
			const manifest = readSnapshotManifest(review.manifest);
			const scope = { reviewId, reviewerId: viewer.id, comparisonId: manifest.comparison.id };
			return {
				manifest,
				binding: review.binding,
				title: review.title,
				checks: [],
				commits: null,
				evidence: review.evidence,
				behaviorChanges: [],
				patterns: patternsOn(review, manifest),
				paths: [],
				marks: marks.filter((mark) => isIn(scope, mark)),
				events: eventsOn(events, reviewId),
			};
		},
		async events(viewer, reviewId, after) {
			if (seenBy(viewer, reviewId) === undefined) {
				return undefined;
			}
			const all = eventsOn(events, reviewId);
			return {
				events: all.filter(({ sequence }) => sequence > after),
				cursor: all.at(-1)?.sequence ?? 0,
			};
		},
		async snapshot(viewer, reviewId, snapshotId) {
			const review = seenBy(viewer, reviewId);
			if (!review?.snapshots.has(snapshotId)) {
				return undefined;
			}
			return {
				manifest: readSnapshotManifest(review.snapshots.get(snapshotId)),
				patch: async (fileId) => review.patches.find((patch) => patch.fileId === fileId),
				text: async (blob) => review.texts[blob],
			};
		},
		transaction(viewer, reviewId, work) {
			const run = async () => {
				const review = seenBy(viewer, reviewId);
				if (review === undefined) {
					return undefined;
				}
				const manifest = readSnapshotManifest(review.manifest);
				const draft = { marks: [...marks], events: [...events] };
				const transaction: ReviewTransaction = {
					snapshotId: review.manifest.snapshotId,
					manifest,
					patterns: patternsOn(review, manifest),
					marks: markStoreOn(draft.marks),
					events: eventsOn(draft.events, reviewId),
					eventOf: async (operationId) =>
						draft.events.find(
							(event) => event.actorId === viewer.id && event.operationId === operationId,
						),
					append: async (event) => {
						const before = eventsOn(draft.events, reviewId).at(-1)?.sequence ?? 0;
						const appended = { ...event, sequence: before + 1 };
						draft.events.push(appended);
						return appended;
					},
				};
				const result = await work(transaction);
				({ marks, events } = draft);
				return result;
			};
			const next = last.then(run);
			last = next.catch(() => undefined);
			return next;
		},
	};
}
