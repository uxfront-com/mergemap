import type {
	Anchor,
	ReviewAction,
	ReviewEvent,
	ReviewEventRequest,
	ReviewMark,
	SnapshotManifest,
} from "@mergemap/contracts";
import {
	applyBatch,
	blobsOf,
	checkAnchor,
	markFile,
	undoBatch,
	unmarkFile,
} from "@mergemap/review";
import type { MarkRequest } from "@mergemap/review";

import type { ReviewTransaction } from "./host";

/** What became of a request: its event and the marks it wrote, or why nothing was written. */
export type Outcome =
	| { ok: true; repeated: boolean; event: ReviewEvent; marks: Array<ReviewMark> }
	| { ok: false; code: "conflict" | "invalid_request"; message: string };

/** What the server says about a request, whatever its body says. */
export interface Session {
	reviewId: string;
	actorId: string;
	/** A time in UTC, as RFC 3339 writes it. */
	at: string;
}

type Refusal = Extract<Outcome, { ok: false }>;

const conflict = (message: string): Refusal => ({ ok: false, code: "conflict", message });
const invalid = (message: string): Refusal => ({ ok: false, code: "invalid_request", message });

function knownAnchor({ comparisonId, fileId, blob, state, target }: Anchor): Anchor {
	const on = { comparisonId, fileId, blob, state };
	if (target.kind === "file") {
		return { ...on, target: { kind: "file" } };
	}
	const { kind, side, startLine, endLine, contextDigest } = target;
	return { ...on, target: { kind, side, startLine, endLine, contextDigest } };
}

/**
 * An action with only the fields the contract names, always in one order. The contract takes a
 * field it doesn't know, and none of those may be saved as if the server had checked it.
 */
function knownAction(action: ReviewAction): ReviewAction {
	switch (action.kind) {
		case "mark-file":
			return {
				kind: action.kind,
				fileId: action.fileId,
				contextDigest: action.contextDigest,
			};
		case "unmark-file":
			return { kind: action.kind, fileId: action.fileId };
		case "mark-group":
			return {
				kind: action.kind,
				patternId: action.patternId,
				manifestDigest: action.manifestDigest,
			};
		case "undo-group":
			return { kind: action.kind, batchId: action.batchId };
		case "add-comment":
			return {
				kind: action.kind,
				commentId: action.commentId,
				anchor: knownAnchor(action.anchor),
				body: action.body,
			};
		case "remove-comment":
		case "restore-comment":
			return { kind: action.kind, commentId: action.commentId };
		case "resolve-finding":
		case "reopen-finding":
			return { kind: action.kind, evidenceId: action.evidenceId };
		case "decide":
			return { kind: action.kind, decision: action.decision, body: action.body };
	}
}

const isSame = (a: ReviewAction, b: ReviewAction): boolean =>
	JSON.stringify(knownAction(a)) === JSON.stringify(knownAction(b));

/** Why an anchor isn't a place in the snapshot, or nothing when it is one. */
export function anchorProblem(anchor: Anchor, manifest: SnapshotManifest): string | undefined {
	if (!checkAnchor(anchor).ok) {
		return "The comment's lines end before they start.";
	}
	const blobs = blobsOf(manifest, anchor.fileId);
	if (anchor.comparisonId !== manifest.comparison.id || blobs === undefined) {
		return "The comment is on a file or a comparison this snapshot doesn't have.";
	}
	const { target, blob } = anchor;
	const isThere =
		target.kind === "file" ? blob === blobs.old || blob === blobs.new : blob === blobs[target.side];
	return isThere
		? undefined
		: "The comment is on a version of the file this snapshot doesn't have.";
}

/** Why an action can't be applied to the snapshot, or nothing when it can. */
function problemOf(
	action: ReviewAction,
	actorId: string,
	{ manifest, events, patterns }: ReviewTransaction,
): string | undefined {
	const addedAs = (commentId: string) =>
		events.find(
			(event) => event.action.kind === "add-comment" && event.action.commentId === commentId,
		);
	switch (action.kind) {
		case "mark-file":
		case "unmark-file":
			return manifest.files.some(({ fileId }) => fileId === action.fileId)
				? undefined
				: "This snapshot changes no file with that ID.";
		case "mark-group":
			return patterns?.some(({ id }) => id === action.patternId)
				? undefined
				: "This snapshot has no group with that ID.";
		case "undo-group":
			// The batch of a group's marks goes by the ID of the operation that made it.
			return events.some(
				(event) =>
					event.action.kind === "mark-group" &&
					event.operationId === action.batchId &&
					event.actorId === actorId &&
					event.comparisonId === manifest.comparison.id,
			)
				? undefined
				: "You have marked no group with that ID on this comparison.";
		case "add-comment":
			return addedAs(action.commentId) === undefined
				? anchorProblem(action.anchor, manifest)
				: "Another comment has that ID.";
		case "remove-comment":
		case "restore-comment": {
			const added = addedAs(action.commentId);
			return added?.actorId === actorId && added.comparisonId === manifest.comparison.id
				? undefined
				: "You have no comment with that ID on this comparison.";
		}
		case "resolve-finding":
		case "reopen-finding":
			return manifest.evidenceIds.includes(action.evidenceId)
				? undefined
				: "This snapshot has no finding with that ID.";
		case "decide":
			return undefined;
	}
}

/** The actions that write marks. */
const marking = new Set<ReviewAction["kind"]>([
	"mark-file",
	"unmark-file",
	"mark-group",
	"undo-group",
]);

/** The marks an event wrote, as they are now. */
async function marksOf(
	event: ReviewEvent,
	{ marks }: ReviewTransaction,
): Promise<Array<ReviewMark>> {
	if (!marking.has(event.action.kind)) {
		return [];
	}
	const { reviewId, comparisonId, actorId: reviewerId, operationId } = event;
	const saved = await marks.transaction({ reviewId, reviewerId, comparisonId }, (own) =>
		own.list(),
	);
	return saved.filter(({ history }) => history.some((entry) => entry.operationId === operationId));
}

/** Writes the marks of an action that has any, or says why it can't and writes nothing. */
async function writeMarks(
	action: ReviewAction,
	by: MarkRequest,
	{ manifest, marks, patterns = [] }: ReviewTransaction,
): Promise<Refusal | undefined> {
	const { files, comparison } = manifest;
	const comparisonId = comparison.id;
	switch (action.kind) {
		case "mark-file": {
			const file = files.find(({ fileId }) => fileId === action.fileId);
			if (file !== undefined) {
				await markFile({ ...by, contextDigest: action.contextDigest }, file, comparisonId, marks);
			}
			return undefined;
		}
		case "unmark-file":
			await unmarkFile({ ...by, comparisonId, fileId: action.fileId }, marks);
			return undefined;
		case "mark-group": {
			const pattern = patterns.find(({ id }) => id === action.patternId);
			if (pattern === undefined) {
				return undefined;
			}
			const { manifestDigest } = action;
			const batch = { ...by, batchId: by.operationId, manifestDigest };
			const result = await applyBatch(batch, { pattern, files }, marks);
			if (result.ok) {
				return undefined;
			}
			return result.reason === "stale-preview"
				? conflict("The group has changed since it was shown.")
				: invalid("The whole change of some files in the group isn't here.");
		}
		case "undo-group":
			await undoBatch({ ...by, comparisonId, batchId: action.batchId }, marks);
			return undefined;
		default:
			return undefined;
	}
}

/**
 * Applies what a reviewer asks for, inside one transaction of the host. A repeat of an operation
 * writes nothing and gives the first event back, even once the review has moved on.
 */
export async function applyEvent(
	{ operationId, snapshotId, action: asked }: ReviewEventRequest,
	{ reviewId, actorId, at }: Session,
	held: ReviewTransaction,
): Promise<Outcome> {
	const first = await held.eventOf(operationId);
	if (first !== undefined) {
		return first.reviewId === reviewId &&
			first.snapshotId === snapshotId &&
			isSame(first.action, asked)
			? { ok: true, repeated: true, event: first, marks: await marksOf(first, held) }
			: conflict("That operation ID was already used for something else.");
	}
	if (snapshotId !== held.snapshotId) {
		return conflict("The review has moved on from that snapshot.");
	}
	const action = knownAction(asked);
	const problem = problemOf(action, actorId, held);
	if (problem !== undefined) {
		return invalid(problem);
	}

	const by = { reviewId, reviewerId: actorId, actorId, operationId, at };
	const refusal = await writeMarks(action, by, held);
	if (refusal !== undefined) {
		return refusal;
	}
	const event = await held.append({
		operationId,
		snapshotId,
		action,
		actorId,
		reviewId,
		comparisonId: held.manifest.comparison.id,
		at,
	});
	return { ok: true, repeated: false, event, marks: await marksOf(event, held) };
}
