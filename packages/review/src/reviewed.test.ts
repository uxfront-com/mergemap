import type { ReviewAction, ReviewEvent } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { isReplacedDecision, reviewedComparison } from "./reviewed";

const digest = `sha256:${"5".repeat(64)}`;
const decide: ReviewAction = { kind: "decide", decision: "approve", body: "" };
const mark: ReviewAction = { kind: "mark-file", fileId: "file_a", contextDigest: digest };
const markGroup: ReviewAction = { kind: "mark-group", patternId: "p", manifestDigest: digest };
const resolve: ReviewAction = { kind: "resolve-finding", evidenceId: "ev_1" };

let sequence = 0;
const did = (
	action: ReviewAction,
	comparisonId: string,
	about: Partial<ReviewEvent> = {},
): ReviewEvent => {
	sequence += 1;
	return {
		sequence,
		operationId: `op_${sequence}`,
		snapshotId: `snap of ${comparisonId}`,
		action,
		actorId: "user_1",
		reviewId: "rev_1",
		comparisonId,
		at: "2026-01-05T10:00:00Z",
		...about,
	};
};

test("the last decision says which comparison was reviewed, whatever was marked since", () => {
	const events = [did(decide, "cmp_1"), did(decide, "cmp_2"), did(mark, "cmp_3")];
	expect(reviewedComparison(events, "user_1")).toBe("cmp_2");
});

test("with no decision, the last mark of a file or a group says it", () => {
	expect(reviewedComparison([did(mark, "cmp_1"), did(mark, "cmp_2")], "user_1")).toBe("cmp_2");
	expect(reviewedComparison([did(mark, "cmp_1"), did(markGroup, "cmp_2")], "user_1")).toBe("cmp_2");
});

test("nobody reviewed a comparison by something else, or by what another person did", () => {
	const unmark: ReviewAction = { kind: "unmark-file", fileId: "file_a" };
	const others = { actorId: "user_2" };
	const events = [
		did(mark, "cmp_1"),
		did(unmark, "cmp_2"),
		did(resolve, "cmp_2"),
		did(decide, "cmp_2", others),
		did(mark, "cmp_3", others),
	];
	expect(reviewedComparison(events, "user_1")).toBe("cmp_1");
	expect(reviewedComparison(events.slice(1), "user_1")).toBeUndefined();
	expect(reviewedComparison([], "user_1")).toBeUndefined();
});

test("a decision is replaced by a later one of its reviewer on its snapshot, and by nothing else", () => {
	const first = did(decide, "cmp_1");
	const marked = did(mark, "cmp_1");
	expect(isReplacedDecision(first, [first, marked])).toBe(false);
	for (const elsewhere of [
		{ actorId: "user_2" },
		{ reviewId: "rev_2" },
		{ snapshotId: "snap_other" },
	]) {
		expect(isReplacedDecision(first, [first, did(decide, "cmp_1", elsewhere)])).toBe(false);
	}
	const second = did(decide, "cmp_1");
	expect(isReplacedDecision(first, [first, second])).toBe(true);
	expect(isReplacedDecision(second, [first, second])).toBe(false);
	// The order that's given counts, and not that of the sequences.
	expect(isReplacedDecision(first, [second, first])).toBe(false);
	expect(isReplacedDecision(second, [second, first])).toBe(true);
	// A mark isn't a decision, so none takes its place.
	expect(isReplacedDecision(marked, [second])).toBe(false);
});
