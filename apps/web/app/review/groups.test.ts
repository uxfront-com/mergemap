import type { Pattern } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { groupNow, representativeOf, totalsOf } from "./groups";
import type { Review } from "./provider";
import { madeUpReview } from "./test-support";

const groupOf = (id: string, fileIds: Array<string>, ruleId = "replace-text"): Pattern => ({
	id,
	ruleId,
	ruleVersion: "1",
	comparisonId: "cmp_1",
	manifestDigest: `sha256:${"6".repeat(64)}`,
	candidates: fileIds,
	matches: fileIds.map((fileId, index) => ({ fileId, occurrences: index + 1 })),
	exceptions: [],
});
/** A review of these paths, whose files go by the paths after a prefix of their own. */
function reviewOf(prefix: string, paths: Array<string>, patterns: Array<Pattern> = []): Review {
	const review = madeUpReview();
	const [file] = review.manifest.files;
	if (file === undefined) {
		throw new Error("The made-up review has files.");
	}
	const files = paths.map((path) => ({ ...file, fileId: `${prefix}${path}`, newPath: path }));
	return { ...review, patterns, manifest: { ...review.manifest, files } };
}

test("group: C2 the first match by path stands for its group, if its whole diff is here", () => {
	const { manifest } = reviewOf("", ["c", "b", "a", "other"]);
	const group = groupOf("pattern_1", ["c", "a", "b"]);
	expect(representativeOf(group, manifest.files)?.fileId).toBe("a");
	const cut = manifest.files.map((file) =>
		file.fileId === "a" ? { ...file, patch: "truncated" as const } : file,
	);
	expect(representativeOf(group, cut)?.fileId).toBe("b");
	expect(representativeOf(groupOf("pattern_2", ["gone"]), cut)).toBeUndefined();
});

test("group: C1 a group's numbers are its files and every place in them", () => {
	expect(totalsOf(groupOf("pattern_1", ["a", "b", "c"]))).toEqual({ files: 3, occurrences: 6 });
});

test("group: C7 the group as it is now is the one of its rule that shares the most paths", () => {
	const old = groupOf("old", ["1a", "1b", "1c"]);
	const before = reviewOf("1", ["a", "b", "c"], [old]);
	const now = (...patterns: Array<Pattern>) =>
		groupNow(old, before, reviewOf("2", ["a", "b", "c", "d"], patterns))?.id;
	const closest = groupOf("closest", ["2a", "2b", "2d"]);
	const otherRule = groupOf("other-rule", ["2a", "2b", "2c"], "insert-lines");
	expect(now(groupOf("one", ["2c"]), closest, otherRule)).toBe("closest");
	expect(now(otherRule, groupOf("none", ["2d"]))).toBeUndefined();
	expect(now()).toBeUndefined();

	const withheld = { ...before, withheld: new Set(["1b"]) };
	expect(groupNow(old, withheld, reviewOf("2", ["a", "b", "c"], [closest]))).toBeUndefined();
});
