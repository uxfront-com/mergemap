import type { ReviewHost } from "@mergemap/api";
import { validate } from "@mergemap/contracts";
import type {
	BehaviorChange,
	Evidence,
	Pattern,
	ReviewMark,
	SnapshotManifest,
} from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { blobsIn, lastSequenceOf } from "@mergemap/review";
import type { ReviewedContent } from "@mergemap/review";
import type { LocalStore } from "@mergemap/sqlite";

import { reviewComparisons } from "./comparisons";
import type { LatestComparison, OpenComparison } from "./comparisons";

/**
 * The one person who calls the host: whoever the store's folder belongs to. While nobody is signed
 * in, the account and the workspace go by this name too.
 */
export const LOCAL = "local";

/** The review a run opened, at the snapshot it opened. */
export interface OpenedReview {
	reviewId: string;
	title: string;
	manifest: SnapshotManifest;
	behaviorChanges: Array<BehaviorChange>;
	evidence: Array<Evidence>;
	patterns: Array<Pattern>;
}

/** The review API's host, and what it serves as the review's latest comparison. */
export interface LocalHost extends ReviewHost<{ id: typeof LOCAL }> {
	latest(): Promise<LatestComparison>;
	/** Opens a comparison of the review, as `review` does. */
	open: ReturnType<typeof reviewComparisons>["open"];
}

/** An ID no request can name, since the contract refuses an empty one. */
const NO_SNAPSHOT = "";

/** A comparison as earlier work is compared by it. This machine reads no checks. */
const reviewedOf = ({
	manifest,
	evidence,
	behaviorChanges,
	patterns,
}: OpenComparison): ReviewedContent => ({
	manifest,
	evidence,
	behaviorChanges,
	patterns,
	checks: null,
});

/**
 * The review API's host over this machine's store and repository. It has only the review one run
 * opened, at the snapshot the review is at now, and the comparisons that review had before. Whoever
 * serves it checks the session first, so every caller is `local`.
 *
 * @param report Takes an unexpected error.
 * @param onEvent Told once an event is saved.
 */
export function localHost(
	store: Pick<LocalStore, "reviews" | "snapshots">,
	repository: Pick<GitRepository, "text" | "changes" | "filesAt" | "texts" | "committedAt">,
	{ reviewId, title, manifest, behaviorChanges, evidence, patterns }: OpenedReview,
	report: (error: unknown) => void,
	onEvent: () => void = () => {},
): LocalHost {
	const { snapshotId } = manifest;
	const { open, latest, earlier, snapshot } = reviewComparisons(
		{ store, repository, report },
		{
			reviewId,
			own: {
				manifest,
				behaviorChanges,
				evidence,
				patterns,
				patch: (fileId) => store.snapshots.patch(snapshotId, fileId),
			},
		},
	);
	return {
		report,
		latest,
		open,
		viewer: async () => ({ id: LOCAL }),
		async review(viewer, id, asked) {
			const shown = id === reviewId ? await open(asked) : undefined;
			if (shown === undefined) {
				return undefined;
			}
			const comparisonId = shown.manifest.comparison.id;
			const scope = { reviewId, reviewerId: viewer.id, comparisonId };
			// One transaction, so the marks and the events are of one moment.
			const done = await store.reviews.transaction(reviewId, async (held) => ({
				marks: await held.marks.transaction(scope, (marks) => marks.list()),
				events: held.events,
			}));
			return {
				...done,
				manifest: shown.manifest,
				history: shown.history(done.events, viewer.id),
				title,
				checks: null,
				commits: null,
				evidence: shown.evidence,
				behaviorChanges: shown.behaviorChanges,
				patterns: shown.patterns,
				paths: [],
			};
		},
		async earlier(viewer, id) {
			if (id !== reviewId) {
				return undefined;
			}
			const had = await earlier();
			const shown = reviewedOf(had.latest);
			const before = had.earlier.map(({ content, ...known }) => ({
				...known,
				...(content && { content: reviewedOf(content) }),
			}));
			const comparisonIds = [...before, { comparisonId: shown.manifest.comparison.id }];
			const done = await store.reviews.transaction(reviewId, async (held) => {
				const marks: Array<ReviewMark> = [];
				for (const { comparisonId } of comparisonIds) {
					const scope = { reviewId, reviewerId: viewer.id, comparisonId };
					marks.push(...(await held.marks.transaction(scope, (own) => own.list())));
				}
				return { marks, events: held.events };
			});
			const named = new Map(
				[shown, ...before.flatMap(({ content }) => content ?? [])].map(({ manifest: of }) => [
					of.comparison.id,
					blobsIn(of),
				]),
			);
			return {
				...done,
				latest: shown,
				earlier: before,
				text: async (comparisonId, blob) =>
					named.get(comparisonId)?.has(blob) ? repository.text(blob) : undefined,
			};
		},
		async events(_viewer, id, after) {
			if (id !== reviewId) {
				return undefined;
			}
			const events = await store.reviews.transaction(reviewId, async (held) => held.events);
			return {
				events: events.filter(({ sequence }) => sequence > after),
				cursor: lastSequenceOf(events),
			};
		},
		async snapshot(_viewer, id, askedId, asked) {
			if (id !== reviewId) {
				return undefined;
			}
			const isNamed = asked?.comparisonId !== undefined || asked?.since !== undefined;
			const shown = await (isNamed ? open(asked) : snapshot(askedId));
			if (shown?.manifest.snapshotId !== askedId) {
				return undefined;
			}
			const blobs = blobsIn(shown.manifest);
			return {
				manifest: shown.manifest,
				async patch(fileId) {
					const text = await shown.patch(fileId);
					if (text === undefined) {
						return undefined;
					}
					const result = validate("file-patch", JSON.parse(text));
					// A patch the contract refuses is as good as lost, and the next run makes it again.
					return result.ok ? result.value : undefined;
				},
				text: async (blob) => (blobs.has(blob) ? repository.text(blob) : undefined),
			};
		},
		async transaction(viewer, id, work) {
			if (id !== reviewId) {
				return undefined;
			}
			// Before the transaction, so reading the snapshot keeps no other run waiting.
			const { manifest: current, patterns: groups } = (await latest()).comparison;
			let isAppended = false;
			const result = await store.reviews.transaction(reviewId, (held) =>
				work({
					// The review can be at a snapshot this run can't read, or have moved on just now.
					snapshotId: held.snapshotId === current.snapshotId ? current.snapshotId : NO_SNAPSHOT,
					manifest: current,
					patterns: groups,
					marks: held.marks,
					events: held.events,
					eventOf: (operationId) => held.eventOf({ actorId: viewer.id, operationId }),
					async append(event) {
						const appended = await held.append(event);
						isAppended = true;
						return appended;
					},
				}),
			);
			// Only now, since the event isn't in the log before the transaction ends.
			if (isAppended) {
				onEvent();
			}
			return result;
		},
	};
}
