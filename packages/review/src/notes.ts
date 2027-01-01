import type { Anchor, DecideAction, ReviewEvent } from "@mergemap/contracts";

/** A comment that stands: one that was added, and isn't removed. */
export interface ReviewComment {
	id: string;
	/** Who wrote it. */
	actorId: string;
	anchor: Anchor;
	body: string;
	/** When it was added, whatever has happened to it since. */
	at: string;
}

export interface ReviewDecision {
	kind: DecideAction["decision"];
	body: string;
	actorId: string;
	at: string;
}

/** What reviewers wrote on one comparison. */
export interface ReviewNotes {
	/** In the order they were added. */
	comments: Array<ReviewComment>;
	decision?: ReviewDecision;
	/** The IDs of the findings whose last action was a resolve, in the order they were resolved. */
	resolvedFindings: Array<string>;
}

/**
 * Works out the comments that stand, the last decision and the findings that are resolved. A comment that was removed and put back
 * is the one it was, with its first time and its first place in the list.
 *
 * @param events The events of one comparison, in the order that counts. For one reviewer's decision
 * and findings, pass only their events.
 */
export function notesOf(events: Array<ReviewEvent>): ReviewNotes {
	const added = new Map<string, ReviewComment>();
	const removed = new Set<string>();
	const resolved = new Set<string>();
	const notes: ReviewNotes = { comments: [], resolvedFindings: [] };
	for (const { action, actorId, at } of events) {
		switch (action.kind) {
			case "add-comment": {
				const { commentId: id, anchor, body } = action;
				added.set(id, { id, actorId, anchor, body, at });
				break;
			}
			case "remove-comment":
				removed.add(action.commentId);
				break;
			case "restore-comment":
				removed.delete(action.commentId);
				break;
			case "resolve-finding":
				resolved.add(action.evidenceId);
				break;
			case "reopen-finding":
				resolved.delete(action.evidenceId);
				break;
			case "decide":
				notes.decision = { kind: action.decision, body: action.body, actorId, at };
				break;
		}
	}
	notes.comments = [...added.values()].filter(({ id }) => !removed.has(id));
	notes.resolvedFindings = [...resolved];
	return notes;
}
