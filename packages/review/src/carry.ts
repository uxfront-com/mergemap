import type {
	BehaviorChange,
	FileChange,
	Pattern,
	ReviewEvent,
	ReviewMark,
	ReviewMarkEvent,
	SnapshotManifest,
} from "@mergemap/contracts";

import { behaviorAround } from "./behavior";
import { behaviorDigest, ruleDigest } from "./digest";
import { isActive, markOf, withEvent } from "./marks";
import type { MarkScope } from "./ports";
import { filesInLatest, knownPathOf } from "./same-files";

/**
 * Why a mark doesn't carry: the file's change is another one, what the reviewer read around it is,
 * its text isn't all there on one of the two comparisons, or the change no longer has the file.
 */
export type ReopenReason = "patch" | "context" | "incomplete" | "not-listed";

/** A file that was marked on the previous comparison, and has to be read again. */
export interface ReopenedFile {
	fileId: string;
	/** Its ID on the latest comparison, which a renamed file has too. */
	latestFileId?: string;
	reason: ReopenReason;
}

/** What a comparison holds that a mark on it rests on. */
export interface CarriedContent {
	manifest: Pick<SnapshotManifest, "comparison" | "files" | "subsystems">;
	behaviorChanges: Array<BehaviorChange>;
	patterns: Array<Pattern>;
}

/** What was done on a review so far. */
export interface Reviewed {
	/** The marks on every comparison of the review. */
	marks: Array<ReviewMark>;
	/** The events on every comparison of the review, in the order that counts. */
	events: Array<ReviewEvent>;
	/**
	 * The latest comparison's ID for a file of any comparison of the review. Where a file has the same
	 * ID on each, that's the ID it's given. Elsewhere, go by path.
	 */
	latestFileId(on: { comparisonId: string; fileId: string }): string | undefined;
}

/** The place of an entry that no event tells of, from an old log: before all the others. */
const BEFORE_ALL = -1;

/** An entry that took a file's mark off, and its place among the reviewer's events. */
interface Unmark {
	entry: ReviewMarkEvent;
	place: number;
}

/** The last unmark of each file, by its ID on the latest comparison, wherever it was made. */
function lastUnmarks(
	marks: Array<ReviewMark>,
	events: Array<ReviewEvent>,
	latestFileId: Reviewed["latestFileId"],
	placeOf: (entry: ReviewMarkEvent) => number,
): Map<string, Unmark> {
	const last = new Map<string, Unmark>();
	const take = (on: { comparisonId: string; fileId: string }, entry: ReviewMarkEvent) => {
		const fileId = latestFileId(on);
		const place = placeOf(entry);
		if (fileId !== undefined && place >= (last.get(fileId)?.place ?? BEFORE_ALL)) {
			last.set(fileId, { entry, place });
		}
	};
	// One that found no mark counts too, since a replay may find one.
	for (const { action, comparisonId, operationId, actorId, at } of events) {
		if (action.kind === "unmark-file") {
			const entry = { kind: "unmarked", operationId, actorId, at } as const;
			take({ comparisonId, fileId: action.fileId }, entry);
		}
	}
	for (const mark of marks) {
		for (const entry of mark.history) {
			if (entry.kind === "unmarked") {
				take(mark, entry);
			}
		}
	}
	return last;
}

/** The behavior around a file, without the file's own ID, which can differ on each comparison. */
const behaviorWithoutId = (content: CarriedContent, file: FileChange): Promise<string> =>
	behaviorDigest(
		behaviorAround(content, file).map((change) =>
			change.entity.kind === "file" ? { ...change, entity: { kind: "file", id: "" } } : change,
		),
	);

/** Finds what a mark's context is on the latest comparison, or nothing when it's another one. */
async function contextReader(
	previous: CarriedContent,
	latest: CarriedContent,
	ruleVersions: Record<string, string>,
) {
	const current = new Set(
		await Promise.all(Object.entries(ruleVersions).map(([id, version]) => ruleDigest(id, version))),
	);
	return async (
		{ contextDigest }: ReviewMark,
		was: FileChange,
		now: FileChange,
	): Promise<string | undefined> => {
		const group = previous.patterns.find(
			({ manifestDigest, matches }) =>
				manifestDigest === contextDigest && matches.some(({ fileId }) => fileId === was.fileId),
		);
		// A mark that was carried from a group has its rule's digest already.
		const rule = group ? await ruleDigest(group.ruleId, group.ruleVersion) : contextDigest;
		if (group !== undefined || current.has(rule)) {
			return current.has(rule) ? rule : undefined;
		}
		const isOfFile = contextDigest === (await behaviorDigest(behaviorAround(previous, was)));
		return isOfFile &&
			(await behaviorWithoutId(previous, was)) === (await behaviorWithoutId(latest, now))
			? behaviorDigest(behaviorAround(latest, now))
			: undefined;
	};
}

/**
 * Carries one reviewer's marks onto the latest comparison of a review, as the review moves there
 * from the previous one. A mark carries when the file has the same patch, whole on both, and the
 * same context: the behavior around it, or the rule of the group it was marked with. An unmark
 * counts wherever it was made, so it also takes off an older mark that the latest comparison has
 * from before.
 *
 * It has to run in the transaction that makes the comparison the latest one. A carried mark has the
 * reviewer's own first entry and makes no event, so nothing of it has to be sent.
 *
 * @param previous Nothing when it can't be read any more. Then no mark carries.
 * @param ruleVersions The version of each rule in use, by its ID.
 * @returns The marks to write on the latest comparison, and the files that have to be read again.
 */
export async function carryMarks(
	{ reviewId, reviewerId }: Pick<MarkScope, "reviewId" | "reviewerId">,
	previous: CarriedContent | undefined,
	latest: CarriedContent,
	reviewed: Reviewed,
	ruleVersions: Record<string, string>,
): Promise<{ marks: Array<ReviewMark>; reopened: Array<ReopenedFile> }> {
	const own = reviewed.marks.filter(
		(mark) => mark.reviewId === reviewId && mark.reviewerId === reviewerId,
	);
	const events = reviewed.events.filter(
		(event) => event.reviewId === reviewId && event.actorId === reviewerId,
	);
	const places = new Map(events.map(({ operationId }, place) => [operationId, place]));
	const placeOf = ({ operationId }: ReviewMarkEvent): number =>
		places.get(operationId) ?? BEFORE_ALL;
	const unmarks = lastUnmarks(own, events, reviewed.latestFileId, placeOf);
	/** The unmark of a file that is newer than what marked it, or nothing. */
	const unmarkAfter = (fileId: string, marked: ReviewMarkEvent): ReviewMarkEvent | undefined => {
		const unmark = unmarks.get(fileId);
		return unmark === undefined || unmark.place < placeOf(marked) ? undefined : unmark.entry;
	};

	const comparisonId = latest.manifest.comparison.id;
	const held = new Map<string, ReviewMark>();
	const written = new Map<string, ReviewMark>();
	for (const mark of own) {
		if (mark.comparisonId !== comparisonId) {
			continue;
		}
		const entry = mark.history.at(-1);
		const unmarked = entry?.kind === "marked" ? unmarkAfter(mark.fileId, entry) : undefined;
		const left = unmarked === undefined ? mark : withEvent(mark, unmarked);
		held.set(mark.fileId, left);
		if (left !== mark) {
			written.set(mark.fileId, left);
		}
	}
	if (previous === undefined) {
		return { marks: [...written.values()], reopened: [] };
	}

	const before = new Map(previous.manifest.files.map((file) => [file.fileId, file]));
	const now = new Map(latest.manifest.files.map((file) => [file.fileId, file]));
	const samePath = filesInLatest(previous.manifest, latest.manifest);
	const byOldPath = new Map(latest.manifest.files.map((file) => [file.oldPath, file]));
	const contextOf = await contextReader(previous, latest, ruleVersions);
	const reopened: Array<ReopenedFile> = [];
	for (const mark of own) {
		const entry = mark.history.at(-1);
		if (
			mark.comparisonId !== previous.manifest.comparison.id ||
			mark.comparisonId === comparisonId ||
			entry?.kind !== "marked"
		) {
			continue;
		}
		const { fileId } = mark;
		const was = before.get(fileId);
		const file = now.get(samePath[fileId] ?? "");
		if (was === undefined || file === undefined) {
			const path = was && knownPathOf(was);
			const renamed = path === undefined ? undefined : byOldPath.get(path);
			reopened.push(
				renamed === undefined
					? { fileId, reason: "not-listed" }
					: { fileId, latestFileId: renamed.fileId, reason: "patch" },
			);
			continue;
		}
		const { fileId: latestFileId, patchDigest } = file;
		const there = held.get(latestFileId);
		if ((there && isActive(there)) || unmarkAfter(latestFileId, entry) !== undefined) {
			continue;
		}
		if (was.patch !== "complete" || file.patch !== "complete") {
			reopened.push({ fileId, latestFileId, reason: "incomplete" });
			continue;
		}
		if (was.patchDigest !== patchDigest || mark.patchDigest !== patchDigest) {
			reopened.push({ fileId, latestFileId, reason: "patch" });
			continue;
		}
		const contextDigest = await contextOf(mark, was, file);
		if (contextDigest === undefined) {
			reopened.push({ fileId, latestFileId, reason: "context" });
			continue;
		}
		// Without the batch, since undoing it is about the comparison it was made on.
		const { batchId: _batchId, ...marked } = entry;
		const about = {
			reviewId,
			reviewerId,
			comparisonId,
			fileId: latestFileId,
			patchDigest,
			contextDigest,
		};
		written.set(latestFileId, markOf(about, there?.history ?? [], marked));
	}
	return { marks: [...written.values()], reopened };
}
