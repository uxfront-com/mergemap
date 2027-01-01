import { UnreadableComparisonError } from "@mergemap/api";
import type { AskedComparison, ComparisonHistory, KnownComparison } from "@mergemap/api";
import { IncompatibleSchemaVersionError } from "@mergemap/contracts";
import type {
	AnalyzerMessage,
	BehaviorChange,
	Comparison,
	Evidence,
	Pattern,
	ReviewEvent,
	SnapshotManifest,
} from "@mergemap/contracts";
import { GitError } from "@mergemap/git";
import type { GitRepository } from "@mergemap/git";
import { filesInLatest, followedFiles, reviewedComparison } from "@mergemap/review";
import { openDraft, SnapshotError } from "@mergemap/snapshot";
import { StoreError } from "@mergemap/sqlite";
import type { LocalStore, SavedComparison } from "@mergemap/sqlite";

import { withSearch } from "./patterns";

/** One comparison of a review, with the text of each patch it has. */
export interface OpenComparison {
	manifest: SnapshotManifest;
	behaviorChanges: Array<BehaviorChange>;
	evidence: Array<Evidence>;
	patterns: Array<Pattern>;
	patch(fileId: string): Promise<string | undefined>;
}

/** What is open, and what the review had around it. */
export interface ShownComparison extends OpenComparison {
	/** The history as one viewer is told it. The events are every reviewer's, in the order that counts. */
	history(events: Array<ReviewEvent>, viewerId: string): ComparisonHistory;
}

/** What a run serves as the review's latest comparison. */
export interface LatestComparison {
	comparison: OpenComparison;
	/**
	 * Whether the review is at it. It isn't when another run moved the review on to a snapshot that
	 * this one can't read. This run's own is then the latest it has, and nothing is written on it.
	 */
	isCurrent: boolean;
}

/** What the comparisons are read from. */
export interface ComparisonSources {
	store: {
		reviews: Pick<LocalStore["reviews"], "comparisons" | "snapshotId">;
		snapshots: Pick<
			LocalStore["snapshots"],
			"manifest" | "patch" | "behaviorChanges" | "evidence" | "groups"
		>;
	};
	repository: Pick<GitRepository, "changes" | "filesAt" | "texts" | "committedAt">;
	/** Takes the error behind a comparison that can't be read. */
	report(error: unknown): void;
}

/** The whole answer of no engine, so each file says that the analysis didn't cover it. */
const unanalyzed: Array<AnalyzerMessage> = [
	{
		type: "complete",
		requestId: "req_since",
		analyzers: [{ id: "mergemap-no-analysis", version: "0.0.0" }],
	},
];

/** The changes from one commit to another, which nothing analyzes. */
async function changesSince(
	repository: ComparisonSources["repository"],
	{ repositoryId, base, head }: Pick<Comparison, "repositoryId" | "base" | "head">,
): Promise<OpenComparison> {
	const revisions = { targetTip: base, base, head, method: "explicit" } as const;
	const draft = await openDraft(repository, { repositoryId, revisions });
	const texts = new Map<string, string>();
	const { manifest } = await draft.finish(unanalyzed, {
		async save(_manifest, patches) {
			for (const { fileId, text } of patches) {
				texts.set(fileId, text);
			}
		},
	});
	return {
		// Without an analysis, a citation that leads nowhere is no finding.
		manifest: { ...manifest, evidenceIds: [] },
		behaviorChanges: [],
		evidence: [],
		patterns: [],
		patch: async (fileId) => texts.get(fileId),
	};
}

/** Makes each thing once, by its key. One that fails is made again the next time. */
function onceEach<T>() {
	const made = new Map<string, Promise<T>>();
	return (key: string, make: () => Promise<T>): Promise<T> => {
		const making =
			made.get(key) ??
			make().catch((error: unknown) => {
				made.delete(key);
				throw error;
			});
		made.set(key, making);
		return making;
	};
}

/** A comparison from before the latest. */
interface Earlier {
	snapshotId: string;
	known: KnownComparison;
}

/** A comparison the review had, the latest included, and how to open it. */
interface Had {
	known: KnownComparison;
	open(): Promise<OpenComparison>;
}

/** The head of a comparison. Only one from an old log needs its saved snapshot to say it. */
const headOf = async ({ known, open }: Had): Promise<string> =>
	known.head ?? (await open()).manifest.comparison.head;

/** Whether a saved snapshot is gone, or this version can't read it. Any other error is a failure. */
export const isUnreadable = (error: unknown): boolean =>
	error instanceof UnreadableComparisonError ||
	error instanceof IncompatibleSchemaVersionError ||
	(error instanceof StoreError && error.code === "invalid-record");

/** Whether Git has no answer for two commits, as for one that is gone. A slow Git may have one later. */
const isLost = (error: unknown): boolean =>
	error instanceof SnapshotError ||
	(error instanceof GitError && (error.code === "failed" || error.code === "unsupported-path"));

const readable = ({ manifest }: OpenComparison): KnownComparison => {
	const { id: comparisonId, base, head } = manifest.comparison;
	return { kind: "readable", comparisonId, base, head };
};

/**
 * The comparisons of the review a run opened: the ones it had, as they were saved, and the changes
 * since one of them. The latest is the one the review is at now, which another run can move on.
 *
 * @param own The comparison this run opened.
 */
export function reviewComparisons(
	{ store, repository, report }: ComparisonSources,
	{ reviewId, own }: { reviewId: string; own: OpenComparison },
) {
	const { snapshotId: ownId, comparison } = own.manifest;
	const readOnce = onceEach<OpenComparison>();
	const makeOnce = onceEach<OpenComparison>();
	const knowOnce = onceEach<KnownComparison>();
	/** The snapshots whose problem was reported, since the latest is asked for again and again. */
	const reported = new Set<string>();

	/** What is known of a saved comparison. Only its manifest says all of an old log's. */
	async function earlierFrom({ snapshotId, comparison: saved }: SavedComparison): Promise<Earlier> {
		if (snapshotId === ownId) {
			return { snapshotId, known: readable(own) };
		}
		try {
			const known = await knowOnce(snapshotId, async () => {
				const manifest = await store.snapshots.manifest(snapshotId);
				if (manifest === undefined) {
					throw new UnreadableComparisonError(`The snapshot ${snapshotId} isn't here.`);
				}
				const { id: comparisonId, base, head } = manifest.comparison;
				return { kind: "readable", comparisonId, base, head };
			});
			return { snapshotId, known };
		} catch (error) {
			// Not swallowed: it's listed as unreadable, and whoever opens it hears why.
			if (!isUnreadable(error)) {
				throw error;
			}
			const { id: comparisonId, base, head } = saved ?? {};
			return { snapshotId, known: { kind: "unreadable", comparisonId, base, head } };
		}
	}

	/** The comparisons before the latest, oldest first. */
	async function listEarlier(latestId: string): Promise<Array<Earlier>> {
		const saved = await Promise.all((await store.reviews.comparisons(reviewId)).map(earlierFrom));
		const end = saved.map(({ known }) => known.comparisonId).lastIndexOf(latestId);
		const before = end === -1 ? saved : saved.slice(0, end);
		// An old log can name one twice, since it didn't say which comparison a snapshot was of.
		const isNamedLater = (id: string, index: number) =>
			id === latestId || before.slice(index + 1).some(({ known }) => known.comparisonId === id);
		return before.filter(
			({ known: { comparisonId } }, index) =>
				comparisonId === undefined || !isNamedLater(comparisonId, index),
		);
	}

	/** @throws UnreadableComparisonError, or the contract's own for another major version. */
	const read = async (snapshotId: string): Promise<OpenComparison> =>
		snapshotId === ownId
			? own
			: readOnce(snapshotId, async () => {
					const { snapshots } = store;
					try {
						const saved = await snapshots.manifest(snapshotId);
						const behaviorChanges = await snapshots.behaviorChanges(snapshotId);
						const evidence = await snapshots.evidence(snapshotId);
						const groups = await snapshots.groups(snapshotId);
						if (saved !== undefined && behaviorChanges !== undefined && evidence !== undefined) {
							const patch = (fileId: string) => snapshots.patch(snapshotId, fileId);
							const patterns = groups?.patterns ?? [];
							const manifest = withSearch(saved, groups?.search);
							return { manifest, behaviorChanges, evidence, patterns, patch };
						}
					} catch (error) {
						if (error instanceof IncompatibleSchemaVersionError || !isUnreadable(error)) {
							throw error;
						}
						if (!reported.has(snapshotId)) {
							reported.add(snapshotId);
							report(error);
						}
					}
					throw new UnreadableComparisonError(`The snapshot ${snapshotId} can't be read.`);
				});

	/** An earlier comparison, without its groups, since none can be marked there. */
	const readEarlier = async (snapshotId: string): Promise<OpenComparison> => ({
		...(await read(snapshotId)),
		patterns: [],
	});

	async function latest(): Promise<LatestComparison> {
		const snapshotId = await store.reviews.snapshotId(reviewId);
		if (snapshotId !== undefined) {
			try {
				return { comparison: await read(snapshotId), isCurrent: true };
			} catch (error) {
				// Not swallowed: the page is told that this run can't go on to it.
				if (!isUnreadable(error)) {
					throw error;
				}
			}
		}
		return { comparison: own, isCurrent: false };
	}

	/** @throws UnreadableComparisonError when Git doesn't have both heads any more. */
	const changesBetween = (base: string, head: string) =>
		makeOnce(`${base} ${head}`, async () => {
			try {
				return await changesSince(repository, {
					repositoryId: comparison.repositoryId,
					base,
					head,
				});
			} catch (error) {
				if (!isLost(error)) {
					throw error;
				}
				report(error);
				throw new UnreadableComparisonError(`${base} can't be compared with ${head}.`, {
					cause: error,
				});
			}
		});

	/**
	 * Opens what is asked for, or the latest comparison. Nothing for a comparison the review never
	 * had.
	 *
	 * The changes since a comparison need only the two heads, so they outlive the saved snapshots.
	 *
	 * @throws UnreadableComparisonError for one it had, and that can't be read any more.
	 */
	async function open(asked: AskedComparison = {}): Promise<ShownComparison | undefined> {
		const { comparison: last } = await latest();
		const lastId = last.manifest.comparison.id;
		const { comparisonId = lastId, since } = asked;
		const had: Array<Had> = [
			...(await listEarlier(lastId)).map(({ known, snapshotId }) => ({
				known,
				open: () => readEarlier(snapshotId),
			})),
			{ known: readable(last), open: async () => last },
		];
		const find = (wanted: string) => had.find(({ known }) => known.comparisonId === wanted);
		const after = find(comparisonId);
		const before = since === undefined ? undefined : find(since);
		if (after === undefined || (since !== undefined && before === undefined)) {
			return undefined;
		}
		const shown =
			before === undefined
				? await after.open()
				: await changesBetween(await headOf(before), await headOf(after));
		const comparisons = had.map(({ known }) => known);
		const known = new Set(comparisons.map((one) => one.comparisonId));
		return {
			...shown,
			history: (events, viewerId) => ({
				comparisons,
				reviewedId: reviewedComparison(
					// Another run can have moved the review on, to where this one has nothing to show.
					events.filter((event) => known.has(event.comparisonId)),
					viewerId,
				),
				opened: { comparisonId, since },
				...(shown !== last && {
					inLatest: (since === undefined ? followedFiles : filesInLatest)(
						shown.manifest,
						last.manifest,
					),
				}),
			}),
		};
	}

	/**
	 * The latest comparison, and each one before it, oldest first, with what was saved of it. One that
	 * can't be read has no `content`. One from an old log that not even its ID is known of is left
	 * out, since nothing that was done can be told to be on it.
	 */
	async function earlier(): Promise<{
		latest: OpenComparison;
		earlier: Array<{ comparisonId: string; head?: string; content?: OpenComparison }>;
	}> {
		const { comparison: last } = await latest();
		const before = await Promise.all(
			(await listEarlier(last.manifest.comparison.id)).map(
				async ({ snapshotId, known: { comparisonId, head } }) => {
					if (comparisonId === undefined) {
						return [];
					}
					try {
						// With its groups, which say by which rule a file was reviewed.
						return [{ comparisonId, head, content: await read(snapshotId) }];
					} catch (error) {
						// Not swallowed: without its content, the answer says what isn't known.
						if (!isUnreadable(error)) {
							throw error;
						}
						return [{ comparisonId, head }];
					}
				},
			),
		);
		return { latest: last, earlier: before.flat() };
	}

	/**
	 * A snapshot the review had, as a page goes on reading it that opened before the review moved on.
	 * Such a page names no comparison. Nothing for a snapshot that the review never had.
	 */
	async function snapshot(snapshotId: string): Promise<OpenComparison | undefined> {
		const had = await store.reviews.comparisons(reviewId);
		const isHad = snapshotId === ownId || had.some((saved) => saved.snapshotId === snapshotId);
		return isHad ? read(snapshotId) : undefined;
	}

	return { open, latest, earlier, snapshot };
}
