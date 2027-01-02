import type { AskedComparison, EarlierAnswer, ReviewAnswer } from "@mergemap/api";
import { ReviewApiError } from "@mergemap/api/client";
import type { ReviewClient } from "@mergemap/api/client";
import { blobsOf } from "@mergemap/review";
import type { EarlierWork } from "@mergemap/review";

import { missing, missingAt } from "./address";
import { isReadOnly, openedIn } from "./opened";
import { NotFoundError, NoTextError, OtherRevisionError } from "./provider";
import type { Notes, Review, ReviewProvider, SavedWork } from "./provider";
import { withRoutes } from "./routes";
import { earlierWithWords, withWords } from "./withheld";

// What the review API answers, as the app's own records. Every provider over that API reads here.

export const isRefusedAs = (
	error: unknown,
	code: ReviewApiError["code"],
): error is ReviewApiError => error instanceof ReviewApiError && error.code === code;

/**
 * Reads a review at what an address names, which is the latest comparison when it names none.
 *
 * @param ask Asks for the review. An older service ignores what it's asked for, and answers the
 * latest comparison.
 * @throws OtherRevisionError for a comparison the review doesn't have, or that can't be read any
 * more. What `ask` throws for the review itself goes through.
 */
export async function askedReview(
	ask: (asked?: AskedComparison) => Promise<ReviewAnswer>,
	{ comparisonId, since }: AskedComparison,
): Promise<ReviewAnswer> {
	if (comparisonId === undefined && since === undefined) {
		return ask();
	}
	const named = [since, comparisonId].filter((id) => id !== undefined);
	const without = (id = named[0] ?? "") => new OtherRevisionError(missing("comparison", id));
	let answer: ReviewAnswer;
	try {
		answer = await ask({ comparisonId, since });
	} catch (error) {
		const said = error instanceof ReviewApiError ? error.error : undefined;
		if (said?.code === "unavailable" && said.reason === "missing") {
			throw new OtherRevisionError(said.message, { cause: error });
		}
		if (!isRefusedAs(error, "not_found")) {
			throw error;
		}
		// The same words as for a review nobody has, so only the review itself tells the two apart.
		const { history } = await ask();
		const has = (id: string) => history?.comparisons.some((known) => known.comparisonId === id);
		throw without(named.find((id) => !has(id)));
	}
	if (answer?.manifest?.comparison !== undefined) {
		const opened = openedIn(answer);
		if (since !== opened.since) {
			throw without(since);
		}
		if (comparisonId !== undefined && comparisonId !== opened.comparisonId) {
			throw without(comparisonId);
		}
	}
	return answer;
}

/**
 * The review of an answer, which has one comparison and no commit to open. Its routes are worked out
 * from the worded manifest, so none of them names what was withheld.
 */
export function reviewIn(answer: ReviewAnswer): Review {
	const { id, viewerId } = answer;
	const { manifest, withheld } = withWords(answer.manifest);
	return withRoutes({
		id,
		title: answer.title,
		scope: { reviewId: id, reviewerId: viewerId, comparisonId: manifest.comparison.id },
		manifest,
		full: manifest,
		pullRequest: answer.pullRequest,
		checks: answer.checks,
		commits: answer.commits,
		opensCommits: false,
		history: answer.history,
		providerCheck: answer.providerCheck,
		newerHead: answer.newerHead,
		withheld,
		evidence: answer.evidence,
		behaviorChanges: answer.behaviorChanges,
		patterns: answer.patterns,
		paths: answer.paths,
	});
}

/** The viewer's own work in an answer. */
export function workIn(
	{ viewerId, manifest, marks, comments, decision, resolvedFindings }: ReviewAnswer,
	drafts: Notes["drafts"],
): SavedWork {
	const { id: comparisonId, head } = manifest.comparison;
	return {
		marks,
		notes: {
			// The reader calls every comment the reviewer's own, so it shows no one else's.
			comments: comments
				.filter(({ actorId }) => actorId === viewerId)
				.map(({ id, anchor, body, at }) => ({ id, anchor, body, at })),
			drafts,
			resolvedFindings: resolvedFindings.map((evidenceId) => ({ evidenceId })),
			...(decision && {
				decision: {
					kind: decision.kind,
					body: decision.body,
					comparisonId,
					head,
					at: decision.at,
				},
			}),
		},
	};
}

const HTTP_NOT_FOUND = 404;

/**
 * Reads the work on the earlier comparisons. Nothing from a service that has no such route, which
 * says nothing of whether the review is there.
 */
export async function askedEarlier(
	asked: Promise<EarlierAnswer>,
): Promise<EarlierWork | undefined> {
	try {
		return earlierWithWords(await asked);
	} catch (error) {
		if (error instanceof ReviewApiError && error.status === HTTP_NOT_FOUND) {
			return undefined;
		}
		throw error;
	}
}

/** What to ask of a file for. The latest comparison goes by its snapshot alone, as it always has. */
const askedOf = (review: Review): AskedComparison | undefined =>
	isReadOnly(review) ? openedIn(review) : undefined;

/**
 * Reads the files of an open review.
 *
 * @param answerTo Waits for each answer, and says what its failure means to this provider.
 */
export const snapshotReads = (
	client: ReviewClient,
	answerTo: <T>(asked: Promise<T>) => Promise<T>,
): Pick<ReviewProvider, "patch" | "anchor" | "lines"> => ({
	async patch(review, fileId, signal) {
		const { id, manifest } = review;
		try {
			return await answerTo(client.patch(id, manifest.snapshotId, fileId, signal, askedOf(review)));
		} catch (error) {
			throw isRefusedAs(error, "not_found")
				? new NotFoundError(missing("changed file", fileId))
				: error;
		}
	},
	async anchor(review, fileId, line) {
		const { id, manifest } = review;
		try {
			return await answerTo(client.anchor(id, manifest.snapshotId, fileId, line, askedOf(review)));
		} catch (error) {
			if (!isRefusedAs(error, "not_found")) {
				throw error;
			}
			const blobs = blobsOf(manifest, fileId);
			const hasSide = line === undefined || blobs?.[line.side] !== null;
			const part = blobs === undefined ? "file" : hasSide ? "line" : "side";
			throw new NotFoundError(missingAt(part, fileId, line));
		}
	},
	async lines(review, fileId, range) {
		const { id, manifest } = review;
		try {
			return await answerTo(client.lines(id, manifest.snapshotId, fileId, range, askedOf(review)));
		} catch (error) {
			if (isRefusedAs(error, "unavailable")) {
				throw new NoTextError(error.message, { cause: error });
			}
			const { side, startLine: number } = range;
			throw isRefusedAs(error, "not_found")
				? new NotFoundError(missingAt("line", fileId, { side, number }))
				: error;
		}
	},
});
