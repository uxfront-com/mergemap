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

const has = (mark: ReviewMark, kind: ReviewMarkEvent["kind"], operationId: string): boolean =>
	mark.history.some((event) => event.kind === kind && event.operationId === operationId);

/** The one place a mark record is built: the mark a file has after it is marked once more. */
function marked(
	request: MarkRequest & { comparisonId: string; contextDigest: string; batchId?: string },
	file: FileChange,
	existing: ReviewMark | undefined,
): ReviewMark {
	const event: ReviewMarkEvent = {
		kind: "marked",
		operationId: request.operationId,
		actorId: request.actorId,
		at: request.at,
	};
	// The top-level operation and batch are those of the latest `marked` event.
	const mark: ReviewMark = {
		reviewerId: request.reviewerId,
		reviewId: request.reviewId,
		comparisonId: request.comparisonId,
		fileId: file.fileId,
		patchDigest: file.patchDigest,
		contextDigest: request.contextDigest,
		operationId: request.operationId,
		history: [...(existing?.history ?? []), event],
	};
	if (request.batchId !== undefined) {
		event.batchId = request.batchId;
		mark.batchId = request.batchId;
	}
	return mark;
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
		if (existing !== undefined && has(existing, "marked", request.operationId)) {
			return existing;
		}
		const mark = marked({ ...request, comparisonId }, file, existing);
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
	const { reviewId, reviewerId, operationId, batchId } = request;
	const { comparisonId, manifestDigest: contextDigest, matches } = current.pattern;
	return store.transaction({ reviewId, reviewerId, comparisonId }, async (marks) => {
		const existing = new Map((await marks.list()).map((mark) => [mark.fileId, mark]));
		const repeated = [...existing.values()].filter((mark) => has(mark, "marked", operationId));
		if (repeated.length > 0) {
			return { ok: true, inserted: repeated };
		}
		if (request.manifestDigest !== contextDigest) {
			return { ok: false, reason: "stale-preview", fileIds: [] };
		}
		const files = new Map(current.files.map((file) => [file.fileId, file]));
		const complete = (fileId: string) => {
			const file = files.get(fileId);
			return file?.patch === "complete" && file.coverage === "complete" ? file : undefined;
		};
		const incomplete = matches.map(({ fileId }) => fileId).filter((fileId) => !complete(fileId));
		if (incomplete.length > 0) {
			return { ok: false, reason: "incomplete", fileIds: incomplete.sort(byCodePoint) };
		}
		const inserted: Array<ReviewMark> = [];
		for (const { fileId } of matches) {
			const file = complete(fileId);
			const mark = existing.get(fileId);
			if (file !== undefined && (mark === undefined || !isActive(mark))) {
				const added = marked({ ...request, comparisonId, contextDigest, batchId }, file, mark);
				inserted.push(added);
				// A pattern that lists a file twice still marks it once.
				existing.set(fileId, added);
			}
		}
		await marks.put(inserted);
		return { ok: true, inserted };
	});
}

/**
 * Undoes a batch: every active mark that batch made is unmarked. A mark made by hand, or marked
 * again by hand after the batch, stays.
 */
export function undoBatch(
	request: MarkRequest & { comparisonId: string; batchId: string },
	store: MarkStore,
): Promise<{ removed: Array<ReviewMark> }> {
	const { reviewId, reviewerId, comparisonId, operationId, batchId, actorId, at } = request;
	return store.transaction({ reviewId, reviewerId, comparisonId }, async (marks) => {
		const existing = await marks.list();
		const repeated = existing.filter((mark) => has(mark, "unmarked", operationId));
		if (repeated.length > 0) {
			return { removed: repeated };
		}
		const removed = existing
			.filter((mark) => isActive(mark) && mark.batchId === batchId)
			.map((mark): ReviewMark => {
				const event: ReviewMarkEvent = { kind: "unmarked", operationId, batchId, actorId, at };
				return { ...mark, history: [...mark.history, event] };
			});
		await marks.put(removed);
		return { removed };
	});
}
