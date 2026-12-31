import type { Anchor, ReviewAction, ReviewEvent } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { notesOf } from "./notes";
import { objectId } from "./test-support";

const anchor: Anchor = {
	comparisonId: "cmp_1",
	fileId: "file_a",
	blob: objectId("2"),
	state: "current",
	target: { kind: "file" },
};
const at = (sequence: number): string => `2026-01-05T10:0${sequence}:00Z`;

/** The events of some actions, one a minute, by one reviewer. */
const eventsOf = (actions: Array<ReviewAction>, actorId = "user_1"): Array<ReviewEvent> =>
	actions.map((action, index) => ({
		sequence: index + 1,
		operationId: `op_${index + 1}`,
		snapshotId: "snap_1",
		action,
		actorId,
		reviewId: "rev_1",
		comparisonId: "cmp_1",
		at: at(index + 1),
	}));

const add = (commentId: string, body = "Why?"): ReviewAction => ({
	kind: "add-comment",
	commentId,
	anchor,
	body,
});

test("C11: no events give no comment and no decision", () => {
	expect(notesOf([])).toEqual({ comments: [], resolvedFindings: [] });
});

test("C11: a comment has who wrote it and when, and a removed one is gone", () => {
	const events = eventsOf([add("c_1"), add("c_2"), { kind: "remove-comment", commentId: "c_1" }]);
	expect(notesOf(events)).toEqual({
		comments: [{ id: "c_2", actorId: "user_1", anchor, body: "Why?", at: at(2) }],
		resolvedFindings: [],
	});
});

test("C11: a restored comment keeps its first time and its first place", () => {
	const events = eventsOf([
		add("c_1"),
		{ kind: "remove-comment", commentId: "c_1" },
		add("c_2"),
		{ kind: "restore-comment", commentId: "c_1" },
	]);
	expect(notesOf(events).comments.map((comment) => [comment.id, comment.at])).toEqual([
		["c_1", at(1)],
		["c_2", at(3)],
	]);
});

test("C11: a comment can be removed again after it was restored", () => {
	const events = eventsOf([
		add("c_1"),
		{ kind: "remove-comment", commentId: "c_1" },
		{ kind: "restore-comment", commentId: "c_1" },
		{ kind: "remove-comment", commentId: "c_1" },
	]);
	expect(notesOf(events).comments).toEqual([]);
});

test("C11: the last decision counts, and marks are no part of the notes", () => {
	const events = eventsOf([
		{ kind: "decide", decision: "approve", body: "" },
		{ kind: "unmark-file", fileId: "file_a" },
		{ kind: "decide", decision: "request-changes", body: "It races." },
	]);
	expect(notesOf(events)).toEqual({
		comments: [],
		decision: { kind: "request-changes", body: "It races.", actorId: "user_1", at: at(3) },
		resolvedFindings: [],
	});
});

const act = (kind: "resolve-finding" | "reopen-finding", evidenceId: string) => ({
	kind,
	evidenceId,
});

test("a finding has the status its last action gave it", () => {
	const events = eventsOf([
		act("resolve-finding", "ev_1"),
		act("resolve-finding", "ev_2"),
		act("resolve-finding", "ev_2"),
		act("reopen-finding", "ev_2"),
		act("reopen-finding", "ev_3"),
		act("resolve-finding", "ev_4"),
		act("reopen-finding", "ev_4"),
		act("resolve-finding", "ev_4"),
	]);
	expect(notesOf(events).resolvedFindings).toEqual(["ev_1", "ev_4"]);
});
