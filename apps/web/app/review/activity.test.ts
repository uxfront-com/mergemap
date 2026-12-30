import type { CheckRun } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { activityOf } from "./activity";
import type { Notes } from "./provider";
import { anchorAt } from "./test-support";
import { findingsText } from "./words";

const comment = (id: string, at: string) => ({
	id,
	at,
	body: "Why?",
	anchor: anchorAt("file_a", 4),
});
const decision = (comparisonId: string, at: string): NonNullable<Notes["decision"]> => ({
	kind: "approve",
	body: "",
	comparisonId,
	head: "3".repeat(40),
	at,
});
const check = (id: string, completedAt: string | null): CheckRun => ({
	id,
	name: id,
	result: completedAt === null ? "pending" : "passed",
	revision: "3".repeat(40),
	output: "",
	completedAt,
	evidenceIds: [],
});

test("C16: activity is newest first, over every comparison, with ties in the order of IDs", () => {
	const notes = [
		{
			comments: [
				comment("c_2", "2026-01-05T10:00:00.000Z"),
				comment("c_1", "2026-01-05T10:00:00Z"),
			],
			decision: decision("cmp_1", "2026-01-05T12:00:00Z"),
		},
		{ comments: [comment("c_3", "2026-01-05T11:00:00Z")] },
		{ comments: [], decision: decision("cmp_2", "2026-01-04T12:00:00Z") },
	];
	// The second one finished at 10:30 in universal time.
	const checks = [check("k_1", null), check("k_2", "2026-01-05T12:30:00+02:00")];
	expect(activityOf(notes, checks).map(({ id }) => id)).toEqual([
		"decision cmp_1",
		"c_3",
		"k_2",
		"c_1",
		"c_2",
		"decision cmp_2",
	]);
	expect(activityOf([], [])).toEqual([]);
});

test("some findings read as their status in words", () => {
	expect(findingsText(0, 0)).toBeUndefined();
	expect(findingsText(1, 0)).toBe("1 open finding");
	expect(findingsText(2, 1)).toBe("2 open findings, 1 resolved");
	expect(findingsText(0, 1)).toBe("1 resolved finding");
});
