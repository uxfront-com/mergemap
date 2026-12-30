import type { Case } from "./case";

/** `count` numbers from 1, each as 3 digits. */
const numbers = (count: number): Array<string> =>
	Array.from({ length: count }, (_, index) => String(index + 1).padStart(3, "0"));

const modified = (fileId: string, path: string, ownerId: string): Case["files"][number] => ({
	fileId,
	path,
	ownerId,
	status: "modified",
});

/** The 131 example outputs that each gain a link to a guide. */
const outputs = numbers(131).map((n) =>
	modified(`file_output_${n}`, `examples/case-${n}/expected.txt`, "sub_examples"),
);

/** The 35 reference pages whose links to the index are rewritten, or nearly. */
const pages = numbers(35).map((n) =>
	modified(`file_page_${n}`, `docs/reference/page-${n}.md`, "sub_reference"),
);

/** The two pages that hold a rewritten link and one more edit. */
const nearMatches = new Map([
	["file_page_012", "The file also changes a heading, which the rule does not explain."],
	["file_page_027", "One link gains a query string the rule does not add."],
]);

const exactPages = pages.filter((page) => !nearMatches.has(page.fileId));

/**
 * Lantern, a fictional documentation project: a pull request of 340 files with two groups of
 * files that change the same way, and two files that nearly do.
 */
export const patterns: Case = {
	folder: "scale/patterns",
	snapshotId: "snap_patterns",
	comparisonId: "cmp_patterns",
	repositoryId: "repo_lantern",
	analyzer: { id: "markdown", version: "0.1.0" },
	systems: [
		{ id: "sys_docs", name: "Documentation" },
		{ id: "sys_tooling", name: "Tooling" },
	],
	subsystems: [
		{ id: "sub_guides", name: "Guides", systemId: "sys_docs" },
		{ id: "sub_reference", name: "Reference", systemId: "sys_docs" },
		{ id: "sub_examples", name: "Examples", systemId: "sys_tooling" },
		{ id: "sub_cli", name: "CLI", systemId: "sys_tooling" },
	],
	files: [
		...outputs,
		...pages,
		...numbers(150).map((n) => ({
			fileId: `file_guide_${n}`,
			path: `docs/guides/guide-${n}.md`,
			ownerId: "sub_guides",
			status: "added" as const,
		})),
		...numbers(24).map((n) =>
			modified(`file_module_${n}`, `packages/cli/src/module-${n}.ts`, "sub_cli"),
		),
	],
	unchangedFiles: [],
	edges: [],
	evidence: [],
	behaviorChanges: [],
	patterns: [
		{
			ruleId: "add-guide-link",
			ruleVersion: "1",
			// 178 occurrences: the first 47 outputs name two diagnostics, and so gain two links.
			matches: outputs.map(({ fileId }, index) => ({ fileId, occurrences: index < 47 ? 2 : 1 })),
			exceptions: [],
		},
		{
			ruleId: "rewrite-index-link",
			ruleVersion: "1",
			// 304 occurrences: 9 links on each page, and one more on the first 7.
			matches: exactPages.map(({ fileId }, index) => ({ fileId, occurrences: index < 7 ? 10 : 9 })),
			exceptions: [...nearMatches].map(([fileId, reason]) => ({ fileId, reason })),
		},
	],
	marks: [
		{ fileId: "file_output_042", reviewerId: "user_1", reviewId: "rev_1", operationId: "op_1" },
	],
};
