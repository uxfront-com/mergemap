import type { ProviderCheck } from "@mergemap/api";
import { expect, test } from "vitest";

import { checkWords } from "./provider-check";

const totals = { files: 340, added: 14_074, removed: 3247 };
const rows: Array<[name: string, check: ProviderCheck, as: string, text: string]> = [
	[
		"incomplete",
		{ kind: "incomplete", ...totals, missing: 3 },
		"alert",
		"This review isn't complete. GitHub lists 3 changed paths that it lacks, so check the pull request on GitHub before you decide.",
	],
	[
		"incomplete by one path",
		{ kind: "incomplete", ...totals, missing: 1 },
		"alert",
		"This review isn't complete. GitHub lists 1 changed path that it lacks, so check the pull request on GitHub before you decide.",
	],
	[
		"unchecked, other-commits",
		{ kind: "unchecked", reason: "other-commits" },
		"note",
		"This review's files weren't compared with GitHub's list, because GitHub's list is for other commits than this review.",
	],
	[
		"unchecked, too-large",
		{ kind: "unchecked", reason: "too-large" },
		"note",
		"This review's files weren't compared with GitHub's list, because GitHub lists only 3,000 files.",
	],
	[
		"unchecked, unavailable",
		{ kind: "unchecked", reason: "unavailable" },
		"note",
		"This review's files weren't compared with GitHub's list, because GitHub didn't give one that could be used. Reload the page to try again.",
	],
	[
		"complete",
		{ kind: "complete", ...totals },
		"count",
		"The same files as GitHub: 340 files, +14,074 −3,247",
	],
	[
		"complete, with thousands of files",
		{ kind: "complete", files: 2999, added: 1, removed: 0 },
		"count",
		"The same files as GitHub: 2,999 files, +1 −0",
	],
];

test.each(rows)("C10 provider check: %s", (_name, check, as, text) => {
	expect(checkWords(check)).toEqual({ as, text });
});
