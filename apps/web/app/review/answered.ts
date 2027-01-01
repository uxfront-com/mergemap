import type { ReviewAnswer } from "@mergemap/api";
import { ReviewApiError } from "@mergemap/api/client";
import type { ReviewClient } from "@mergemap/api/client";
import { blobsOf } from "@mergemap/review";

import { missing, missingAt } from "./address";
import { NotFoundError, NoTextError } from "./provider";
import type { Notes, Review, ReviewProvider, SavedWork } from "./provider";
import { withWords } from "./withheld";

// What the review API answers, as the app's own records. Every provider over that API reads here.

export const isRefusedAs = (
	error: unknown,
	code: ReviewApiError["code"],
): error is ReviewApiError => error instanceof ReviewApiError && error.code === code;

/** The review of an answer, which has one comparison and no commit to open. */
export function reviewIn(answer: ReviewAnswer): Review {
	const { id, viewerId } = answer;
	const { manifest, withheld } = withWords(answer.manifest);
	return {
		id,
		title: answer.title,
		scope: { reviewId: id, reviewerId: viewerId, comparisonId: manifest.comparison.id },
		manifest,
		full: manifest,
		pullRequest: answer.pullRequest,
		checks: answer.checks,
		commits: answer.commits,
		opensCommits: false,
		providerCheck: answer.providerCheck,
		withheld,
		evidence: answer.evidence,
		behaviorChanges: answer.behaviorChanges,
		patterns: answer.patterns,
		paths: answer.paths,
	};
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

/**
 * Reads the files of an open review.
 *
 * @param answerTo Waits for each answer, and says what its failure means to this provider.
 */
export const snapshotReads = (
	client: ReviewClient,
	answerTo: <T>(asked: Promise<T>) => Promise<T>,
): Pick<ReviewProvider, "patch" | "anchor" | "lines"> => ({
	async patch({ id, manifest }, fileId, signal) {
		try {
			return await answerTo(client.patch(id, manifest.snapshotId, fileId, signal));
		} catch (error) {
			throw isRefusedAs(error, "not_found")
				? new NotFoundError(missing("changed file", fileId))
				: error;
		}
	},
	async anchor({ id, manifest }, fileId, line) {
		try {
			return await answerTo(client.anchor(id, manifest.snapshotId, fileId, line));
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
	async lines({ id, manifest }, fileId, range) {
		try {
			return await answerTo(client.lines(id, manifest.snapshotId, fileId, range));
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
