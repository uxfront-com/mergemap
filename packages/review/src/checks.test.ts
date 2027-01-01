import type { CheckRun } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { carryMarks } from "./carry";
import { reopenedFindings } from "./checks";
import { behaviorDigest } from "./digest";
import { markFile } from "./marks";
import { memoryMarkStore } from "./memory";
import { comparison, fileChange, objectId } from "./test-support";

const check = (
	name: string,
	result: CheckRun["result"],
	...evidenceIds: Array<string>
): CheckRun => ({
	id: `check_${name}_${result}`,
	name,
	result,
	revision: objectId("c"),
	output: "",
	completedAt: null,
	evidenceIds,
});

test("carry: C7 a check's new result reopens the finding that rested on it, and no mark", async () => {
	const files = [fileChange("a")];
	const contentOf = (id: string) => ({
		manifest: { comparison: { ...comparison, id }, files, subsystems: [] },
		behaviorChanges: [],
		patterns: [],
	});
	const reviewer = { reviewId: "rev_1", reviewerId: "user_1" };
	const request = {
		...reviewer,
		actorId: "user_1",
		operationId: "op_1",
		at: "2026-01-05T10:00:00Z",
		contextDigest: await behaviorDigest([]),
	};
	const mark = await markFile(request, fileChange("a"), "cmp_1", memoryMarkStore());
	const reviewed = { marks: [mark], events: [], latestFileId: () => "file_a" };

	const carried = await carryMarks(reviewer, contentOf("cmp_1"), contentOf("cmp_2"), reviewed, {});
	const reopened = reopenedFindings(
		["ev_1", "ev_2"],
		[check("tests", "passed", "ev_1"), check("lint", "passed", "ev_2")],
		[check("tests", "failed"), check("lint", "passed")],
	);

	expect(carried).toMatchObject({ marks: [{ fileId: "file_a" }], reopened: [] });
	expect(reopened).toEqual([
		{ evidenceId: "ev_1", check: "tests", before: ["passed"], now: ["failed"] },
	]);
});

test("a check that is gone reopens its finding, and one that nobody resolved isn't listed", () => {
	const before = [check("tests", "passed", "ev_1", "ev_open")];
	expect(reopenedFindings(["ev_1"], before, [])).toEqual([
		{ evidenceId: "ev_1", check: "tests", before: ["passed"], now: [] },
	]);
	expect(reopenedFindings([], before, [])).toEqual([]);
});

test("checks of one name are compared together, in any order", () => {
	const before = [check("tests", "passed", "ev_1"), check("tests", "skipped", "ev_1")];
	const swapped = [check("tests", "skipped"), check("tests", "passed")];
	expect(reopenedFindings(["ev_1"], before, swapped)).toEqual([]);
	expect(reopenedFindings(["ev_1"], before, [...swapped, check("tests", "failed")])).toEqual([
		{
			evidenceId: "ev_1",
			check: "tests",
			before: ["passed", "skipped"],
			now: ["failed", "passed", "skipped"],
		},
	]);
});
