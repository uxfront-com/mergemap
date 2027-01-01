import type {
	FileChange,
	Pattern,
	ReviewEvent,
	ReviewMark,
	ReviewMarkEvent,
} from "@mergemap/contracts";

import { applyBatch, isActive, markFile, markOf, undoBatch, unmarkFile, withEvent } from "./marks";
import { memoryMarkStore } from "./memory";
import type { MarkScope, MarkStore } from "./ports";

/** An event as this machine holds it, with its place on the service once that's known. */
export interface KnownEvent {
	/** Its `sequence` is this machine's own, which says when it got here. */
	event: ReviewEvent;
	/** The service's sequence. Unset for an event that the service isn't known to have. */
	serviceSequence?: number;
}

/**
 * The events in the one order that both sides give them, which is the service's. An event without a
 * place there comes right after the last one that this machine knew when it was made, so work that is
 * held back here covers nothing that came back later. Once the service has it, its place there
 * counts, and it can then cover something newer on both sides.
 *
 * @param known Every event of a review, by this machine's sequence.
 */
export function inServiceOrder(known: Array<KnownEvent>): Array<ReviewEvent> {
	let latest = 0;
	return known
		.map(({ event, serviceSequence }) => {
			latest = Math.max(latest, serviceSequence ?? 0);
			return { event, place: serviceSequence ?? latest };
		})
		// A sort that keeps equal ones as they are, so an event stays after the one it's placed by.
		.sort((a, b) => a.place - b.place)
		.map(({ event }) => event);
}

/** The highest sequence of some events in any order, or 0. */
export const lastSequenceOf = (events: Array<ReviewEvent>): number =>
	events.reduce((last, { sequence }) => Math.max(last, sequence), 0);

/** What marks are made on: the files of the open comparison, and its groups. */
export interface MarkedContent {
	files: Array<FileChange>;
	patterns: Array<Pattern>;
}

/** What is left of a mark without the operations that events tell of, or nothing. */
function withoutEvents(mark: ReviewMark, told: ReadonlySet<string>): ReviewMark | undefined {
	const history = mark.history.filter(({ operationId }) => !told.has(operationId));
	if (history.length === mark.history.length) {
		return mark;
	}
	const marked = history.filter(({ kind }) => kind === "marked").at(-1);
	if (marked === undefined) {
		return undefined;
	}
	const { batchId: _batchId, ...about } = mark;
	const { operationId, batchId } = marked;
	return { ...about, operationId, history, ...(batchId !== undefined && { batchId }) };
}

/** Marks a group's files: those of the group as it's listed, or else those its batch has here. */
async function replayBatch(
	batch: Parameters<typeof applyBatch>[0],
	patternId: string,
	comparisonId: string,
	{ files, patterns }: MarkedContent,
	marks: Array<ReviewMark>,
	store: MarkStore,
): Promise<void> {
	const { operationId, manifestDigest } = batch;
	const listed = patterns.find((pattern) => pattern.id === patternId);
	if (listed !== undefined && (await applyBatch(batch, { pattern: listed, files }, store)).ok) {
		return;
	}
	const fileIds = marks.flatMap(({ fileId, history }) =>
		history.some((event) => event.kind === "marked" && event.operationId === operationId)
			? [fileId]
			: [],
	);
	const pattern: Pattern = {
		id: patternId,
		ruleId: "",
		ruleVersion: "",
		comparisonId,
		manifestDigest,
		candidates: fileIds,
		matches: fileIds.map((fileId) => ({ fileId, occurrences: 1 })),
		exceptions: [],
	};
	// Each was whole when the batch marked it, whatever a later analysis says of it.
	const whole = files.map((file): FileChange => ({
		...file,
		patch: "complete",
		coverage: "complete",
	}));
	await applyBatch(batch, { pattern, files: whole }, store);
}

/** An entry that a mark here has, with the mark as it was before the replay. */
interface CarriedEntry {
	mark: ReviewMark;
	entry: ReviewMarkEvent;
}

/** Puts back what one operation on another comparison left in marks here, as `carryMarks` wrote it. */
function replayCarried(
	carried: Array<CarriedEntry>,
	scope: MarkScope,
	store: MarkStore,
): Promise<void> {
	return store.transaction(scope, async (marks) => {
		const existing = new Map((await marks.list()).map((mark) => [mark.fileId, mark]));
		await marks.put(
			carried.flatMap(({ mark, entry }) => {
				const made = existing.get(mark.fileId);
				if (entry.kind === "marked") {
					return [markOf(mark, made?.history ?? [], entry)];
				}
				return made !== undefined && isActive(made) ? [withEvent(made, entry)] : [];
			}),
		);
	});
}

/**
 * Makes one reviewer's marks on a comparison again from their events. What was carried to a mark
 * from another comparison counts at the place of its own event. What no event tells of, in a mark
 * from an old log, stays as it is, and so does a mark on a file that the comparison doesn't list.
 *
 * @param events The events in the order that counts, those of every comparison of the review. Those
 * of anyone else are left out.
 * @param marks The marks as they are.
 */
export async function replayMarks(
	scope: MarkScope,
	events: Array<ReviewEvent>,
	marks: Array<ReviewMark>,
	content: MarkedContent,
): Promise<Array<ReviewMark>> {
	const { reviewId, reviewerId, comparisonId } = scope;
	const own = events.filter((event) => event.actorId === reviewerId);
	const told = new Set(own.map(({ operationId }) => operationId));
	const files = new Map(content.files.map((file) => [file.fileId, file]));
	const store = memoryMarkStore(
		marks.flatMap((mark) => (files.has(mark.fileId) ? (withoutEvents(mark, told) ?? []) : [])),
	);
	const carried = new Map<string, Array<CarriedEntry>>();
	for (const mark of marks) {
		for (const entry of files.has(mark.fileId) ? mark.history : []) {
			const ofOperation = carried.get(entry.operationId) ?? [];
			ofOperation.push({ mark, entry });
			carried.set(entry.operationId, ofOperation);
		}
	}
	for (const { action, actorId, operationId, at, comparisonId: madeOn } of own) {
		if (madeOn !== comparisonId) {
			await replayCarried(carried.get(operationId) ?? [], scope, store);
			continue;
		}
		const by = { reviewId, reviewerId, actorId, operationId, at };
		switch (action.kind) {
			case "mark-file": {
				const file = files.get(action.fileId);
				if (file !== undefined) {
					const { contextDigest } = action;
					await markFile({ ...by, contextDigest }, file, comparisonId, store);
				}
				break;
			}
			case "unmark-file":
				await unmarkFile({ ...by, comparisonId, fileId: action.fileId }, store);
				break;
			case "mark-group": {
				const { patternId, manifestDigest } = action;
				const batch = { ...by, batchId: operationId, manifestDigest };
				await replayBatch(batch, patternId, comparisonId, content, marks, store);
				break;
			}
			case "undo-group":
				await undoBatch({ ...by, comparisonId, batchId: action.batchId }, store);
				break;
		}
	}
	return [...marks.filter(({ fileId }) => !files.has(fileId)), ...store.marks(scope)];
}
