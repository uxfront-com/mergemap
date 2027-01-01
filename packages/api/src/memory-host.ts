import { readSnapshotManifest } from "@mergemap/contracts";
import type {
	CheckRun,
	Evidence,
	FileChange,
	Pattern,
	ReviewEvent,
	ReviewMark,
	SnapshotManifest,
} from "@mergemap/contracts";
import {
	blobsIn,
	filePatch,
	filesInLatest,
	followedFiles,
	patchDigest,
	reviewedComparison,
} from "@mergemap/review";
import type { MarkScope, MarkStore, ReviewedContent } from "@mergemap/review";

import { UnreadableComparisonError } from "./host";
import type {
	AskedComparison,
	ComparisonHistory,
	ReviewBinding,
	ReviewHost,
	ReviewTransaction,
} from "./host";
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
	/** The commit the pull request is on, when the review's latest comparison isn't of it. */
	newerHead?: string;
	/** The groups of files with the same edit. None, by default. */
	patterns?: Array<Pattern>;
	/**
	 * What a comparison has in place of the review's own evidence and of no checks, by its ID. Its
	 * checks are `null` where nobody could read them.
	 */
	found?: Record<string, { evidence: Array<Evidence>; checks: Array<CheckRun> | null }>;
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

/** What was found on one comparison of a review. */
const foundOn = ({ found, evidence }: MemoryReview, { comparison }: SnapshotManifest) =>
	found?.[comparison.id] ?? { evidence, checks: [] };

const eventsOn = (events: Array<ReviewEvent>, reviewId: string) =>
	events.filter((event) => event.reviewId === reviewId);

/** A side of a changed file, or nothing where the file isn't there. */
const sideOf = (file: FileChange, side: "old" | "new") => {
	const [blob, mode] = [file[`${side}Blob`], file[`${side}Mode`]];
	return blob === null || mode === null ? undefined : { blob, mode };
};

const pathOf = ({ newPath, oldPath }: FileChange) => newPath ?? oldPath ?? "";

/**
 * The files that differ between the heads of two comparisons with one base, without renames. A
 * head has a file that its comparison doesn't list as the base has it, which the other one says.
 */
async function filesBetween(
	before: SnapshotManifest,
	after: SnapshotManifest,
): Promise<Array<FileChange>> {
	const [old, now] = [before, after].map(
		({ files }) => new Map(files.map((file) => [pathOf(file), file])),
	);
	const listed = new Map([...(old ?? []), ...(now ?? [])]);
	const changes = [...listed].map(async ([path, file]): Promise<Array<FileChange>> => {
		const [was, is] = [old?.get(path), now?.get(path)].map((change) =>
			change === undefined ? sideOf(file, "old") : sideOf(change, "new"),
		);
		if (was?.blob === is?.blob && was?.mode === is?.mode) {
			return [];
		}
		const sides = {
			oldPath: was === undefined ? null : path,
			oldBlob: was?.blob ?? null,
			oldMode: was?.mode ?? null,
			newPath: is === undefined ? null : path,
			newBlob: is?.blob ?? null,
			newMode: is?.mode ?? null,
		};
		return [
			{
				...sides,
				fileId: file.fileId,
				patch: file.patch,
				ownerIds: file.ownerIds,
				status: was === undefined ? "added" : is === undefined ? "removed" : "modified",
				patchDigest: await patchDigest(sides),
				coverage: "partial",
			},
		];
	});
	return (await Promise.all(changes)).flat().sort((a, b) => (pathOf(a) < pathOf(b) ? -1 : 1));
}

/** The changes from the head of one comparison to that of another, as a comparison of its own. */
async function changesSince(
	before: SnapshotManifest,
	after: SnapshotManifest,
): Promise<SnapshotManifest> {
	const name = `${before.comparison.id}_to_${after.comparison.id}`;
	return {
		...after,
		snapshotId: `snap_${name}`,
		comparison: {
			...after.comparison,
			id: name,
			targetTip: before.comparison.head,
			base: before.comparison.head,
			method: "explicit",
		},
		files: await filesBetween(before, after),
		unchangedFiles: [],
		edges: [],
		coverage: [],
		evidenceIds: [],
	};
}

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
	/** Loses a saved snapshot, whose comparison the review still had. */
	lose(reviewId: string, snapshotId: string): void;
} {
	const held = new Map(
		reviews.map((review) => [
			review.reviewId,
			{
				...review,
				snapshots: new Map([[review.manifest.snapshotId, review.manifest]]),
				/** The snapshot of each comparison the review had, oldest first. */
				history: [review.manifest.snapshotId],
				lost: new Set<string>(),
			},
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

	type Held = NonNullable<ReturnType<typeof seenBy>>;

	/** The comparisons the review had, each with its snapshot, and whether that was lost. */
	const historyOf = ({ snapshots, history, lost }: Held) =>
		history.map((snapshotId) => {
			const manifest = readSnapshotManifest(snapshots.get(snapshotId));
			const { id: comparisonId, base, head } = manifest.comparison;
			return { comparisonId, base, head, manifest, isLost: lost.has(snapshotId) };
		});

	/** What is asked for. Nothing for a comparison that the review never had. */
	async function opening(
		review: Held,
		{ comparisonId, since }: AskedComparison = {},
	): Promise<{ manifest: SnapshotManifest; history: ComparisonHistory } | undefined> {
		if (comparisonId === undefined && since === undefined) {
			// Before the history is read, since the current snapshot may be of another version.
			readSnapshotManifest(review.manifest);
		}
		const had = historyOf(review);
		const latest = had.at(-1);
		const find = (id: string) => had.find((known) => known.comparisonId === id);
		const head = comparisonId === undefined ? latest : find(comparisonId);
		const before = since === undefined ? undefined : find(since);
		if (head === undefined || (since !== undefined && before === undefined)) {
			return undefined;
		}
		// The changes since a comparison need only the two heads, which a real host has in Git.
		if (before === undefined && head.isLost) {
			throw new UnreadableComparisonError("The snapshot was lost.");
		}
		const manifest =
			before === undefined ? head.manifest : await changesSince(before.manifest, head.manifest);
		const isLatest = head === latest && before === undefined;
		return {
			manifest,
			history: {
				comparisons: had.map(({ comparisonId: id, base, head: commit, isLost }) => ({
					kind: isLost ? "unreadable" : "readable",
					comparisonId: id,
					base,
					head: commit,
				})),
				opened: { comparisonId: head.comparisonId, since },
				...(!isLatest &&
					latest !== undefined && {
						inLatest: (before === undefined ? followedFiles : filesInLatest)(
							manifest,
							latest.manifest,
						),
					}),
			},
		};
	}

	return {
		reported,
		report: (error) => void reported.push(error),
		viewer: async (context) => users.find(({ id }) => id === context.req.header("x-user")),
		move(reviewId, manifest) {
			const review = held.get(reviewId);
			if (review === undefined) {
				throw new Error(`The host holds no review ${reviewId}.`);
			}
			const comparisonOf = (snapshotId: string) =>
				readSnapshotManifest(review.snapshots.get(snapshotId)).comparison.id;
			review.snapshots.set(manifest.snapshotId, manifest);
			review.manifest = manifest;
			const now = comparisonOf(manifest.snapshotId);
			review.history = [
				...review.history.filter((snapshotId) => comparisonOf(snapshotId) !== now),
				manifest.snapshotId,
			];
		},
		lose(reviewId, snapshotId) {
			held.get(reviewId)?.lost.add(snapshotId);
		},
		async review(viewer, reviewId, asked) {
			const review = seenBy(viewer, reviewId);
			const opened = review && (await opening(review, asked));
			if (review === undefined || opened === undefined) {
				return undefined;
			}
			const { manifest, history } = opened;
			const isSince = history.opened.since !== undefined;
			const done = eventsOn(events, reviewId);
			const scope = { reviewId, reviewerId: viewer.id, comparisonId: manifest.comparison.id };
			const { evidence, checks } = foundOn(review, manifest);
			return {
				manifest,
				history: { ...history, reviewedId: reviewedComparison(done, viewer.id) },
				binding: review.binding,
				newerHead: review.newerHead,
				title: review.title,
				checks,
				commits: null,
				evidence: isSince ? [] : evidence,
				behaviorChanges: [],
				patterns: patternsOn(review, manifest),
				paths: [],
				marks: marks.filter((mark) => isIn(scope, mark)),
				events: done,
			};
		},
		async earlier(viewer, reviewId) {
			const review = seenBy(viewer, reviewId);
			if (review === undefined) {
				return undefined;
			}
			const had = historyOf(review);
			const contentOf = (manifest: SnapshotManifest): ReviewedContent => ({
				manifest,
				...foundOn(review, manifest),
				behaviorChanges: [],
				patterns: patternsOn(review, manifest),
			});
			return {
				latest: contentOf(readSnapshotManifest(review.manifest)),
				earlier: had.slice(0, -1).map(({ comparisonId, head, manifest, isLost }) => ({
					comparisonId,
					head,
					...(!isLost && { content: contentOf(manifest) }),
				})),
				marks: marks.filter((mark) => mark.reviewId === reviewId && mark.reviewerId === viewer.id),
				events: eventsOn(events, reviewId),
				async text(comparisonId, blob) {
					const of = had.find((known) => known.comparisonId === comparisonId);
					return of && blobsIn(of.manifest).has(blob) ? review.texts[blob] : undefined;
				},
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
		async snapshot(viewer, reviewId, snapshotId, asked) {
			const review = seenBy(viewer, reviewId);
			const text = async (blob: string) => review?.texts[blob];
			const opened = asked && review && (await opening(review, asked));
			if (opened !== undefined && opened.manifest.snapshotId === snapshotId) {
				const { files, comparison } = opened.manifest;
				return {
					manifest: opened.manifest,
					async patch(fileId) {
						const file = files.find((changed) => changed.fileId === fileId);
						return file && filePatch(file, comparison.id, { text });
					},
					text,
				};
			}
			if (asked !== undefined || !review?.snapshots.has(snapshotId)) {
				return undefined;
			}
			return {
				manifest: readSnapshotManifest(review.snapshots.get(snapshotId)),
				patch: async (fileId) => review.patches.find((patch) => patch.fileId === fileId),
				text,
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
