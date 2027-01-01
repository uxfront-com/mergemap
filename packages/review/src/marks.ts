import type { FileChange, Pattern, ReviewMark, ReviewMarkEvent } from "@mergemap/contracts";

import { byCodePoint } from "./order";
import type { MarkStore } from "./ports";

/** Who asks for a mark, as which operation, and when. The caller passes the time. */
export interface MarkRequest {
	reviewId: string;
	reviewerId: string;
	actorId: string;
	/** One ID for each thing a reviewer does. A request that repeats one writes nothing. */
	operationId: string;
	/** A time in UTC, as RFC 3339 writes it. */
	at: string;
}

/** A request to mark every file of a pattern the reviewer was shown. */
export interface BatchRequest extends MarkRequest {
	batchId: string;
	/** The `manifestDigest` of the preview the reviewer confirmed. */
	manifestDigest: string;
}

/** The marks a batch added, or why it was refused. A refusal has written nothing. */
export type BatchResult =
	| { ok: true; inserted: Array<ReviewMark> }
	| { ok: false; reason: "stale-preview" | "incomplete"; fileIds: Array<string> };

/** Whether a file counts as reviewed: the last event in the mark's history is `marked`. */
export function isActive(mark: ReviewMark): boolean {
	return mark.history.at(-1)?.kind === "marked";
}

/** Whether a file's whole change is here, which marking it with its group needs. */
export function isComplete({ patch, coverage }: FileChange): boolean {
	return patch === "complete" && coverage === "complete";
}

const byFileId = (a: ReviewMark, b: ReviewMark): number => byCodePoint(a.fileId, b.fileId);

const idsOf = (marks: Array<ReviewMark>): Array<string> =>
	marks.map((mark) => mark.fileId).sort(byCodePoint);

/** Whether an operation unmarked the file, whatever has happened to the mark since. */
const wasUnmarkedBy = (mark: ReviewMark, operationId: string): boolean =>
	mark.history.some((event) => event.kind === "unmarked" && event.operationId === operationId);

/** The mark with one more event at the end of its history. */
export const withEvent = (mark: ReviewMark, event: ReviewMarkEvent): ReviewMark => ({
	...mark,
	history: [...mark.history, event],
});

/** What a request adds to a mark's history. */
function eventOf(
	kind: ReviewMarkEvent["kind"],
	request: MarkRequest & { batchId?: string },
): ReviewMarkEvent {
	const { operationId, actorId, at, batchId } = request;
	const event: ReviewMarkEvent = { kind, operationId, actorId, at };
	if (batchId !== undefined) {
		event.batchId = batchId;
	}
	return event;
}

/** The one place a mark record is built: the mark a file has once `event` marks it. */
export function markOf(
	about: Omit<ReviewMark, "operationId" | "batchId" | "history">,
	earlier: Array<ReviewMarkEvent>,
	event: ReviewMarkEvent,
): ReviewMark {
	// The top-level operation and batch are those of the latest `marked` event.
	const mark: ReviewMark = {
		reviewerId: about.reviewerId,
		reviewId: about.reviewId,
		comparisonId: about.comparisonId,
		fileId: about.fileId,
		patchDigest: about.patchDigest,
		contextDigest: about.contextDigest,
		operationId: event.operationId,
		history: [...earlier, event],
	};
	if (event.batchId !== undefined) {
		mark.batchId = event.batchId;
	}
	return mark;
}

/**
 * The mark as an operation left it when it marked the file, whatever has happened to it since, or
 * nothing when the operation never did. A retry returns it, so it reads as the first call did.
 *
 * @param contextDigest The retried request's digest. An event has none, so once a later operation
 * has marked the file again, only the request still says what this one saw. The patch digest needs
 * no such care: a file has one patch in a comparison.
 */
function asMarkedBy(
	mark: ReviewMark,
	operationId: string,
	contextDigest: string,
): ReviewMark | undefined {
	const index = mark.history.findIndex(
		(event) => event.kind === "marked" && event.operationId === operationId,
	);
	const event = mark.history[index];
	if (event === undefined) {
		return undefined;
	}
	const about = mark.operationId === operationId ? mark : { ...mark, contextDigest };
	return markOf(about, mark.history.slice(0, index), event);
}

/**
 * Marks one file as reviewed, by hand. Marking a file a batch marked makes the mark the
 * reviewer's own, so undoing that batch leaves it.
 *
 * @param request Its `contextDigest` says what the reviewer saw of the file.
 */
export function markFile(
	request: MarkRequest & { contextDigest: string },
	file: FileChange,
	comparisonId: string,
	store: MarkStore,
): Promise<ReviewMark> {
	const { reviewId, reviewerId } = request;
	return store.transaction({ reviewId, reviewerId, comparisonId }, async (marks) => {
		const existing = (await marks.list()).find((mark) => mark.fileId === file.fileId);
		const repeated = existing && asMarkedBy(existing, request.operationId, request.contextDigest);
		if (repeated !== undefined) {
			return repeated;
		}
		const { fileId, patchDigest } = file;
		const { contextDigest } = request;
		const mark = markOf(
			{ reviewId, reviewerId, comparisonId, fileId, patchDigest, contextDigest },
			existing?.history ?? [],
			eventOf("marked", request),
		);
		await marks.put([mark]);
		return mark;
	});
}

/**
 * Marks every matched file of a pattern that this reviewer hasn't marked, in one transaction.
 * It is refused with `stale-preview` when the pattern is no longer the one the reviewer was
 * shown, so the caller shows a new preview, and with `incomplete` when a matched file's change
 * isn't all here.
 *
 * @param current The pattern as it matches now, and the comparison's files.
 */
export function applyBatch(
	request: BatchRequest,
	current: { pattern: Pattern; files: Array<FileChange> },
	store: MarkStore,
): Promise<BatchResult> {
	const { reviewId, reviewerId, operationId } = request;
	const { comparisonId, manifestDigest: contextDigest, matches } = current.pattern;
	return store.transaction({ reviewId, reviewerId, comparisonId }, async (marks) => {
		const existing = new Map((await marks.list()).map((mark) => [mark.fileId, mark]));
		const repeated = [...existing.values()].flatMap(
			(mark) => asMarkedBy(mark, operationId, request.manifestDigest) ?? [],
		);
		if (repeated.length > 0) {
			return { ok: true, inserted: repeated.sort(byFileId) };
		}
		if (request.manifestDigest !== contextDigest) {
			return { ok: false, reason: "stale-preview", fileIds: [] };
		}
		const files = new Map(current.files.map((file) => [file.fileId, file]));
		const complete = (fileId: string) => {
			const file = files.get(fileId);
			return file !== undefined && isComplete(file) ? file : undefined;
		};
		const incomplete = matches.map(({ fileId }) => fileId).filter((fileId) => !complete(fileId));
		if (incomplete.length > 0) {
			return { ok: false, reason: "incomplete", fileIds: incomplete.sort(byCodePoint) };
		}
		const event = eventOf("marked", request);
		const inserted: Array<ReviewMark> = [];
		for (const { fileId } of matches) {
			const file = complete(fileId);
			const mark = existing.get(fileId);
			if (file !== undefined && (mark === undefined || !isActive(mark))) {
				const { patchDigest } = file;
				const added = markOf(
					{ reviewId, reviewerId, comparisonId, fileId, patchDigest, contextDigest },
					mark?.history ?? [],
					event,
				);
				inserted.push(added);
				// A pattern that lists a file twice still marks it once.
				existing.set(fileId, added);
			}
		}
		await marks.put(inserted);
		return { ok: true, inserted: inserted.sort(byFileId) };
	});
}

/**
 * Undoes a batch: every active mark that batch made is unmarked. A mark made by hand, or marked
 * again by hand after the batch, stays.
 *
 * @returns The IDs of the files it unmarked, sorted. It returns no marks, since a mark that is made
 * again later no longer holds what a retry would have to repeat.
 */
export function undoBatch(
	request: MarkRequest & { comparisonId: string; batchId: string },
	store: MarkStore,
): Promise<{ removed: Array<string> }> {
	const { reviewId, reviewerId, comparisonId, operationId, batchId } = request;
	return store.transaction({ reviewId, reviewerId, comparisonId }, async (marks) => {
		const existing = await marks.list();
		const repeated = existing.filter((mark) => wasUnmarkedBy(mark, operationId));
		if (repeated.length > 0) {
			return { removed: idsOf(repeated) };
		}
		const event = eventOf("unmarked", request);
		const undone = existing
			.filter((mark) => isActive(mark) && mark.batchId === batchId)
			.map((mark) => withEvent(mark, event));
		await marks.put(undone);
		return { removed: idsOf(undone) };
	});
}

/**
 * Takes the mark off one file, whether the reviewer or a batch made it. Undoing that batch later
 * skips the file.
 *
 * @returns The file's ID, or nothing when the file has no active mark. An operation that unmarked
 * the file gives the same answer again, even once the file is marked again.
 */
export function unmarkFile(
	request: MarkRequest & { comparisonId: string; fileId: string },
	store: MarkStore,
): Promise<{ removed: Array<string> }> {
	const { reviewId, reviewerId, comparisonId, fileId, operationId } = request;
	return store.transaction({ reviewId, reviewerId, comparisonId }, async (marks) => {
		const mark = (await marks.list()).find((existing) => existing.fileId === fileId);
		if (mark === undefined) {
			return { removed: [] };
		}
		if (wasUnmarkedBy(mark, operationId)) {
			return { removed: [fileId] };
		}
		if (!isActive(mark)) {
			return { removed: [] };
		}
		await marks.put([withEvent(mark, eventOf("unmarked", request))]);
		return { removed: [fileId] };
	});
}
