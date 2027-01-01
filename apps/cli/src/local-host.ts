import type { ReviewHost } from "@mergemap/api";
import { validate } from "@mergemap/contracts";
import type { BehaviorChange, Evidence, Pattern, SnapshotManifest } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import type { LocalStore } from "@mergemap/sqlite";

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

/** An ID no request can name, since the contract refuses an empty one. */
const NO_SNAPSHOT = "";

const blobsIn = ({ files, unchangedFiles }: SnapshotManifest): Set<string> =>
	new Set([
		...files.flatMap(({ oldBlob, newBlob }) => [oldBlob, newBlob].filter((blob) => blob !== null)),
		...unchangedFiles.map(({ blob }) => blob),
	]);

/**
 * The review API's host over this machine's store and repository. It has only the review and the
 * snapshot one run opened. Whoever serves it checks the session first, so every caller is `local`.
 *
 * @param report Takes an unexpected error.
 * @param onEvent Told once an event is saved.
 */
export function localHost(
	store: Pick<LocalStore, "reviews" | "snapshots">,
	repository: Pick<GitRepository, "text">,
	{ reviewId, title, manifest, behaviorChanges, evidence, patterns }: OpenedReview,
	report: (error: unknown) => void,
	onEvent: () => void = () => {},
): ReviewHost<{ id: typeof LOCAL }> {
	const { snapshotId, comparison } = manifest;
	const blobs = blobsIn(manifest);
	return {
		report,
		viewer: async () => ({ id: LOCAL }),
		async review(viewer, id) {
			if (id !== reviewId) {
				return undefined;
			}
			const scope = { reviewId, reviewerId: viewer.id, comparisonId: comparison.id };
			// One transaction, so the marks and the events are of one moment.
			const done = await store.reviews.transaction(reviewId, async (held) => ({
				marks: await held.marks.transaction(scope, (marks) => marks.list()),
				events: held.events,
			}));
			return {
				...done,
				manifest,
				title,
				checks: null,
				commits: null,
				evidence,
				behaviorChanges,
				patterns,
				paths: [],
			};
		},
		async events(_viewer, id, after) {
			if (id !== reviewId) {
				return undefined;
			}
			const events = await store.reviews.transaction(reviewId, async (held) => held.events);
			return {
				events: events.filter(({ sequence }) => sequence > after),
				cursor: events.at(-1)?.sequence ?? 0,
			};
		},
		async snapshot(_viewer, id, askedId) {
			if (id !== reviewId || askedId !== snapshotId) {
				return undefined;
			}
			return {
				manifest,
				async patch(fileId) {
					const text = await store.snapshots.patch(snapshotId, fileId);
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
			let isAppended = false;
			const result = await store.reviews.transaction(reviewId, (held) =>
				work({
					// Once another run has moved the review on, nothing can be written from this one.
					snapshotId: held.snapshotId === snapshotId ? snapshotId : NO_SNAPSHOT,
					manifest,
					patterns,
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
