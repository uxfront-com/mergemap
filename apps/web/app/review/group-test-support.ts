import { files } from "@mergemap/api/made-up-review";
import type { MadeUpReview } from "@mergemap/api/made-up-review";
import type { MemoryReview } from "@mergemap/api/memory-host";
import type { Pattern, ReviewAction } from "@mergemap/contracts";

/** A group of two files of the made-up review, on one of its comparisons. */
export const madeUpGroup = (comparisonId = "cmp_1", digit = "6"): Pattern => ({
	id: "pattern_1",
	ruleId: "replace-text",
	ruleVersion: "1",
	comparisonId,
	manifestDigest: `sha256:${digit.repeat(64)}`,
	transformation: { kind: "replace-text", from: "limit", to: "retries" },
	candidates: [files.changed, files.lost],
	matches: [files.changed, files.lost].map((fileId) => ({ fileId, occurrences: 2 })),
	exceptions: [],
});

/** What marks a group as it was shown. */
export const markOf = ({ id: patternId, manifestDigest }: Pattern): ReviewAction => ({
	kind: "mark-group",
	patternId,
	manifestDigest,
});

/** The made-up review with these groups, in a list that a test can change later. */
export const withGroups = (review: MadeUpReview, patterns: Array<Pattern>): MemoryReview => ({
	...review,
	patterns,
});
