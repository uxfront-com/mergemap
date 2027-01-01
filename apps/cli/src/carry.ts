import { randomUUID } from "node:crypto";

import type { ReviewMark, SnapshotManifest } from "@mergemap/contracts";
import { carryMarks, isActive, ruleVersions } from "@mergemap/review";
import type { CarriedContent } from "@mergemap/review";
import type { LocalStore, TakeOff } from "@mergemap/sqlite";

import { isUnreadable } from "./comparisons";
import { LOCAL } from "./local-host";

/** What the terminal says when marks stay behind for want of the analysis they were made on. */
export const notCarried =
	"Your marks weren't carried over, since the saved analysis they were made on can't be read.";

/** On this machine a file's ID is made from its path, so it's the same on each comparison. */
const latestFileId = ({ fileId }: { fileId: string }): string => fileId;

/** A saved manifest, or nothing when it's gone or this version can't read it. */
export async function savedManifest(
	snapshots: Pick<LocalStore["snapshots"], "manifest">,
	snapshotId: string,
): Promise<SnapshotManifest | undefined> {
	try {
		return await snapshots.manifest(snapshotId);
	} catch (error) {
		// Not swallowed: whoever asks goes on without it, as when the saved analyses were cleared.
		if (!isUnreadable(error)) {
			throw error;
		}
		return undefined;
	}
}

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
 *
 * @returns Whether it was settled here which marks carry. It wasn't when the snapshot before can't be
 * read, so the service may know better.
 */
export async function moveReview(
	{ reviews, snapshots }: Pick<LocalStore, "reviews" | "snapshots">,
	reviewId: string,
	latest: CarriedContent & { manifest: SnapshotManifest },
	say: (line: string) => void,
): Promise<boolean> {
	const { snapshotId, comparison } = latest.manifest;
	let areRuledOn = true;
	let isLeftBehind = false;
	await reviews.setSnapshotId(reviewId, snapshotId, comparison, {
		reviewerId: LOCAL,
		newOperationId: randomUUID,
		async carry({ snapshotId: leftId, comparisonId: savedId, marks, events }) {
			if (savedId === comparison.id) {
				return [];
			}
			const previous = await contentOf(snapshots, leftId);
			areRuledOn = previous !== undefined;
			// A log that doesn't say which comparison was left can have marks on any but this one.
			const isLeft = (id: string) =>
				id === savedId || (savedId === undefined && id !== comparison.id);
			isLeftBehind =
				previous === undefined && marks.some((mark) => isActive(mark) && isLeft(mark.comparisonId));
			const carried = await carryMarks(
				{ reviewId, reviewerId: LOCAL },
				previous,
				latest,
				{ marks, events, latestFileId },
				ruleVersions,
			);
			return carried.marks;
		},
	});
	// Only now, since a move that fails leaves every mark where it was.
	if (isLeftBehind) {
		say(notCarried);
	}
	return areRuledOn;
}

/**
 * Takes off what the reviewer unmarked on another comparison, as it comes back from the service, also
 * when the mark comes back after its unmark. An unmark of a file takes an older mark off the latest
 * comparison, by the rules of `carryMarks`. An undo takes off each mark that its group still holds,
 * on every comparison, since no event says which files those are. It leaves a file that the group no
 * longer held where it was undone, like one that was marked again on its own.
 *
 * A mark with no event here has no place among the others, so only a new unmark takes it off.
 */
export const takeOffOn =
	(reviewId: string, latest: CarriedContent): TakeOff =>
	async (added, { marks, events }) => {
		const undone = new Map(
			added.flatMap((event) =>
				event.action.kind === "undo-group" ? [[event.action.batchId, event] as const] : [],
			),
		);
		const unmarkedIds = new Set(
			added.flatMap(({ action }) => (action.kind === "unmark-file" ? [action.fileId] : [])),
		);
		const told = new Set(events.map(({ operationId }) => operationId));
		const ofGroups = marks.flatMap((mark): Array<ReviewMark> => {
			const undo = undone.get(mark.history.at(-1)?.operationId ?? "");
			if (undo === undefined || !isActive(mark) || undo.action.kind !== "undo-group") {
				return [];
			}
			const { operationId, actorId, at, action } = undo;
			const markThere = marks.find(
				({ comparisonId, fileId }) => comparisonId === undo.comparisonId && fileId === mark.fileId,
			);
			if (markThere !== undefined && markThere.history.at(-1)?.operationId !== action.batchId) {
				return [];
			}
			const entry = {
				kind: "unmarked",
				operationId,
				actorId,
				at,
				batchId: action.batchId,
			} as const;
			return [{ ...mark, history: [...mark.history, entry] }];
		});
		const left = marks.filter(
			(mark) =>
				(unmarkedIds.has(mark.fileId) || told.has(mark.history.at(-1)?.operationId ?? "")) &&
				!ofGroups.some(
					({ comparisonId, fileId }) =>
						comparisonId === mark.comparisonId && fileId === mark.fileId,
				),
		);
		const ofFiles = await carryMarks(
			{ reviewId, reviewerId: LOCAL },
			undefined,
			latest,
			{ marks: left, events, latestFileId },
			ruleVersions,
		);
		return [...ofGroups, ...ofFiles.marks];
	};
