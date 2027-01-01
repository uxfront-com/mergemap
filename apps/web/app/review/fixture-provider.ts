import { fixtureNames, openFixture } from "@mergemap/replay";
import type { FixtureName, FixtureProvider } from "@mergemap/replay";
import { anchorAt, blobsOf, filePatch, linesIn } from "@mergemap/review";
import type { MarkScope } from "@mergemap/review";
import { ref } from "vue";

import { missing, missingAt } from "./address";
import { browserStore } from "./browser-store";
import type { Lock } from "./browser-store";
import { browserWork } from "./browser-work";
import { NotFoundError, NoTextError } from "./provider";
import type { Review, ReviewProvider } from "./provider";
import { withRoutes } from "./routes";

/** Who reviews a fixture that records no mark. */
const localReviewer = "local";

/** The recorded review the home page starts with. */
const sample: FixtureName = "pr-482";

/** Whose work a fixture's is: the reviewer its recorded mark names, or this browser's. */
function scopeOf(name: FixtureName, { review }: FixtureProvider): MarkScope {
	const comparisonId = review.manifest.comparison.id;
	const { reviewId = name, reviewerId = localReviewer } = review.marks[0] ?? {};
	return { reviewId, reviewerId, comparisonId };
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

	const store = browserStore(storage, lock, (scope) =>
		[...opened.values()]
			.flatMap(({ review }) => review.marks)
			.filter(
				(mark) =>
					mark.reviewId === scope.reviewId &&
					mark.reviewerId === scope.reviewerId &&
					mark.comparisonId === scope.comparisonId,
			),
	);

	return {
		async open(reviewId, comparisonId, since) {
			const [name, fixture] = await fixtureOf(reviewId);
			if (since !== undefined) {
				// A recorded review has no comparison from before it.
				throw new NotFoundError(missing("comparison", since));
			}
			const { review } = fixture;
			const full = review.manifest;
			const id = comparisonId ?? full.comparison.id;
			const manifest = [full, ...review.commitManifests].find(
				({ comparison }) => comparison.id === id,
			);
			if (manifest === undefined) {
				throw new NotFoundError(missing("comparison", id));
			}
			const atComparison: Review = {
				id: name,
				scope: { ...scopeOf(name, fixture), comparisonId: id },
				manifest,
				full,
				pullRequest: review.pullRequest,
				checks: review.checks,
				commits: review.commits,
				opensCommits: true,
				evidence: review.evidence,
				behaviorChanges: review.behaviorChanges,
				patterns: review.patterns,
				paths: [],
			};
			// A path names no comparison of its own, and its stops are on the whole pull request.
			return manifest === full
				? withRoutes({
						...atComparison,
						paths: review.paths,
						teaching: new Set(review.paths.map((path) => path.id)),
					})
				: atComparison;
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
			const result = await anchorAt(review.manifest, fixture, fileId, line);
			if (!result.ok) {
				throw new NotFoundError(missingAt(result.missing, fileId, line));
			}
			return result.anchor;
		},
		async lines({ id, manifest }, fileId, range) {
			const [, fixture] = await fixtureOf(id);
			const { side, startLine: number } = range;
			const blob = blobsOf(manifest, fileId)?.[side];
			const text = blob ? await fixture.text(blob) : undefined;
			if (blob && text === undefined) {
				throw new NoTextError("This file's text isn't here.");
			}
			const lines = text === undefined ? undefined : linesIn(text, range);
			if (lines === undefined) {
				throw new NotFoundError(missingAt("line", fileId, { side, number }));
			}
			return lines;
		},
		...browserWork(store),
		notices: ref([]),
		start: ref({ reviewId: sample, label: "the sample review" }),
		// Nothing times a recorded review.
		reached: () => {},
	};
}
