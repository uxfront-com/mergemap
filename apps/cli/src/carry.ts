import type { SnapshotManifest } from "@mergemap/contracts";
import { carryMarks, isActive, ruleVersions } from "@mergemap/review";
import type { CarriedContent } from "@mergemap/review";
import type { LocalStore } from "@mergemap/sqlite";

import { isUnreadable } from "./comparisons";
import { LOCAL } from "./local-host";

/** What the terminal says when marks stay behind for want of the analysis they were made on. */
export const notCarried =
	"Your marks weren't carried over, since the saved analysis they were made on can't be read.";

/** The snapshot a review was at, or nothing when it's gone or this version can't read it. */
async function contentOf(
	snapshots: LocalStore["snapshots"],
	snapshotId: string,
): Promise<CarriedContent | undefined> {
	try {
		const manifest = await snapshots.manifest(snapshotId);
		const behaviorChanges = await snapshots.behaviorChanges(snapshotId);
		const patterns = (await snapshots.groups(snapshotId))?.patterns ?? [];
		return manifest && behaviorChanges && { manifest, behaviorChanges, patterns };
	} catch (error) {
		// Not swallowed: the reviewer is told that their marks stay behind.
		if (!isUnreadable(error)) {
			throw error;
		}
		return undefined;
	}
}

/**
 * Makes a saved snapshot the review's current one, and carries the reviewer's marks onto it when it
 * is of another comparison than the one before.
 */
export async function moveReview(
	{ reviews, snapshots }: Pick<LocalStore, "reviews" | "snapshots">,
	reviewId: string,
	latest: CarriedContent & { manifest: SnapshotManifest },
	say: (line: string) => void,
): Promise<void> {
	const { snapshotId, comparison } = latest.manifest;
	let isLeftBehind = false;
	await reviews.setSnapshotId(reviewId, snapshotId, comparison, {
		reviewerId: LOCAL,
		async carry({ snapshotId: leftId, comparisonId: savedId, marks, events }) {
			if (savedId === comparison.id) {
				return [];
			}
			const previous = await contentOf(snapshots, leftId);
			// A log that doesn't say which comparison was left can have marks on any but this one.
			const isLeft = (id: string) =>
				id === savedId || (savedId === undefined && id !== comparison.id);
			isLeftBehind =
				previous === undefined && marks.some((mark) => isActive(mark) && isLeft(mark.comparisonId));
			const carried = await carryMarks(
				{ reviewId, reviewerId: LOCAL },
				previous,
				latest,
				// On this machine a file's ID is made from its path, so it's the same on each comparison.
				{ marks, events, latestFileId: ({ fileId }) => fileId },
				ruleVersions,
			);
			return carried.marks;
		},
	});
	// Only now, since a move that fails leaves every mark where it was.
	if (isLeftBehind) {
		say(notCarried);
	}
}
