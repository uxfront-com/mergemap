import type { Anchor } from "@mergemap/contracts";
import { fixtureNames, openFixture } from "@mergemap/replay";
import type { FixtureName, FixtureProvider } from "@mergemap/replay";
import { contextDigest, filePatch, splitLines } from "@mergemap/review";
import type { MarkScope, SourceProvider } from "@mergemap/review";

import { lineName, missing } from "./address";
import type { FileLine } from "./address";
import { browserStore } from "./browser-store";
import type { Lock } from "./browser-store";
import { NotFoundError } from "./provider";
import type { Review, ReviewProvider } from "./provider";

/** Who reviews a fixture that records no mark. */
const localReviewer = "local";

/** Whose work a fixture's is: the reviewer its recorded mark names, or this browser's. */
function scopeOf(name: FixtureName, { review }: FixtureProvider): MarkScope {
	const comparisonId = review.manifest.comparison.id;
	const { reviewId = name, reviewerId = localReviewer } = review.marks[0] ?? {};
	return { reviewId, reviewerId, comparisonId };
}

/** A file's blob on each side. A file the review leaves as it is has the same one on both. */
function blobsOf({ manifest }: Review, fileId: string) {
	const changed = manifest.files.find((file) => file.fileId === fileId);
	if (changed !== undefined) {
		return { old: changed.oldBlob, new: changed.newBlob };
	}
	const blob = manifest.unchangedFiles.find((file) => file.fileId === fileId)?.blob;
	return blob === undefined ? undefined : { old: blob, new: blob };
}

/** A line as an anchor's target, with the digest of the text around it. */
async function targetAt(
	sources: SourceProvider,
	blob: string,
	line: FileLine,
): Promise<Anchor["target"]> {
	const { side, number } = line;
	const lines = splitLines((await sources.text(blob)) ?? "");
	if (number > lines.length) {
		throw new NotFoundError(missing("line", lineName(line)));
	}
	const digest = await contextDigest(lines, number, number);
	return { kind: "lines", side, startLine: number, endLine: number, contextDigest: digest };
}

/**
 * Serves the recorded reviews, each under its fixture's name, and keeps the reviewer's work in
 * this browser.
 *
 * @param storage Gives the browser's storage. It may throw, as a browser does that blocks it.
 */
export function fixtureReviews(
	storage: () => Pick<Storage, "getItem" | "setItem">,
	lock: Lock,
): ReviewProvider {
	const opened = new Map<FixtureName, FixtureProvider>();
	async function fixtureOf(reviewId: string): Promise<[FixtureName, FixtureProvider]> {
		const name = fixtureNames.find((fixture) => fixture === reviewId);
		if (name === undefined) {
			throw new NotFoundError(`There is no review “${reviewId}”.`);
		}
		const fixture = opened.get(name) ?? (await openFixture(name));
		opened.set(name, fixture);
		return [name, fixture];
	}

	return {
		async open(reviewId, comparisonId) {
			const [name, fixture] = await fixtureOf(reviewId);
			const { review } = fixture;
			const full = review.manifest;
			const id = comparisonId ?? full.comparison.id;
			const manifest = [full, ...review.commitManifests].find(
				({ comparison }) => comparison.id === id,
			);
			if (manifest === undefined) {
				throw new NotFoundError(missing("comparison", id));
			}
			return {
				id: name,
				scope: { ...scopeOf(name, fixture), comparisonId: id },
				manifest,
				full,
				pullRequest: review.pullRequest,
				checks: review.checks,
				commits: review.commits,
				evidence: review.evidence,
				behaviorChanges: review.behaviorChanges,
				patterns: review.patterns,
				// A path names no comparison of its own, and its stops are on the whole pull request.
				paths: manifest === full ? review.paths : [],
			};
		},
		async patch(review, fileId) {
			const [, fixture] = await fixtureOf(review.id);
			const file = review.manifest.files.find((changed) => changed.fileId === fileId);
			if (file === undefined) {
				throw new NotFoundError(missing("changed file", fileId));
			}
			return filePatch(file, review.manifest.comparison.id, fixture);
		},
		async anchor(review, fileId, line) {
			const [, fixture] = await fixtureOf(review.id);
			const blobs = blobsOf(review, fileId);
			if (blobs === undefined) {
				throw new NotFoundError(missing("file", fileId));
			}
			const blob = line === undefined ? (blobs.new ?? blobs.old) : blobs[line.side];
			if (blob === null) {
				throw new NotFoundError(`The file “${fileId}” has no text on that side.`);
			}
			return {
				comparisonId: review.manifest.comparison.id,
				fileId,
				blob,
				state: "current",
				target: line === undefined ? { kind: "file" } : await targetAt(fixture, blob, line),
			};
		},
		...browserStore(storage, lock, (scope) =>
			[...opened.values()]
				.flatMap(({ review }) => review.marks)
				.filter(
					(mark) =>
						mark.reviewId === scope.reviewId &&
						mark.reviewerId === scope.reviewerId &&
						mark.comparisonId === scope.comparisonId,
				),
		),
	};
}
