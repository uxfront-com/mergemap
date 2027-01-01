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

/** What a mark was before the first operation that an event tells of, or nothing. */
function withoutEvents(mark: ReviewMark, told: ReadonlySet<string>): ReviewMark | undefined {
	const first = mark.history.findIndex(({ operationId }) => told.has(operationId));
	if (first === -1) {
		return mark;
	}
	const history = mark.history.slice(0, first);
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

/** Puts entries back in marks here, in their order, as `carryMarks` or the service wrote them. */
function replayCarried(
	carried: Array<CarriedEntry>,
	scope: MarkScope,
	store: MarkStore,
): Promise<void> {
	return store.transaction(scope, async (marks) => {
		const existing = new Map((await marks.list()).map((mark) => [mark.fileId, mark]));
		const written = new Map<string, ReviewMark>();
		for (const { mark, entry } of carried) {
			const { fileId } = mark;
			const made = written.get(fileId) ?? existing.get(fileId);
			if (entry.kind === "marked") {
				written.set(fileId, markOf(mark, made?.history ?? [], entry));
			} else if (made !== undefined && isActive(made)) {
				written.set(fileId, withEvent(made, entry));
			}
		}
		await marks.put([...written.values()]);
	});
}

/**
 * Makes one reviewer's marks on a comparison again from their events. What was carried to a mark
 * from another comparison counts at the place of its own event. What no event tells of counts right
 * after the operation that it follows in the mark's history, as in a mark that the service gave, or
 * before all the others, as in one from an old log. A mark on a file that the comparison doesn't list
 * stays as it is.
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
	/** The entries of each operation here, each with those after it that no event tells of. */
	const carried = new Map<string, Array<CarriedEntry>>();
	for (const mark of marks) {
		let last: string | undefined;
		for (const entry of files.has(mark.fileId) ? mark.history : []) {
			last = told.has(entry.operationId) ? entry.operationId : last;
			if (last !== undefined) {
				const ofOperation = carried.get(last) ?? [];
				ofOperation.push({ mark, entry });
				carried.set(last, ofOperation);
			}
		}
	}
	for (const { action, actorId, operationId, at, comparisonId: madeOn } of own) {
		const entries = carried.get(operationId) ?? [];
		if (madeOn !== comparisonId) {
			await replayCarried(entries, scope, store);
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
		const untold = entries.filter(({ entry }) => entry.operationId !== operationId);
		if (untold.length > 0) {
			await replayCarried(untold, scope, store);
		}
	}
	return [...marks.filter(({ fileId }) => !files.has(fileId)), ...store.marks(scope)];
}
