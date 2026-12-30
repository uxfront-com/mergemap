import { fixtureNames, openFixture } from "@mergemap/replay";

import { missing } from "./address";
import { NotFoundError } from "./provider";
import type { ReviewProvider } from "./provider";

/** Serves the recorded reviews, each under its fixture's name. */
export const fixtureReviews: ReviewProvider = {
	async open(reviewId, comparisonId) {
		const name = fixtureNames.find((fixture) => fixture === reviewId);
		if (name === undefined) {
			throw new NotFoundError(`There is no review “${reviewId}”.`);
		}
		const { manifest, evidence, behaviorChanges, patterns, paths } = (await openFixture(name))
			.review;
		if (comparisonId !== undefined && comparisonId !== manifest.comparison.id) {
			throw new NotFoundError(missing("comparison", comparisonId));
		}
		return { id: name, manifest, evidence, behaviorChanges, patterns, paths };
	},
};
