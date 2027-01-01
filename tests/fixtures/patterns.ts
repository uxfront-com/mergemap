import { exceptionReasons } from "../../packages/review/src/patterns";
import type { Case, CaseChange } from "./case";

/** `count` numbers from 1, each as 3 digits. */
const numbers = (count: number): Array<string> =>
	Array.from({ length: count }, (_, index) => String(index + 1).padStart(3, "0"));

const modified = (fileId: string, path: string, ownerId: string): CaseChange => ({
	fileId,
	path,
	ownerId,
	status: "modified",
});

const textOf = (lines: Array<string>): string => lines.map((line) => `${line}\n`).join("");

/** How many outputs name two diagnostics, and so gain two links. */
const doubleOutputs = 47;

/** One example's output, where each diagnostic's code is the number of the guide on it. */
function outputText(index: number, linked: boolean): string {
	const codes = index < doubleOutputs ? [index + 1, index + 51] : [index + 1];
	const diagnostics = codes.flatMap((code) => {
		const guide = String(code).padStart(3, "0");
		const diagnostic = `warning L${guide}: line ${code + 4} breaks this rule`;
		return linked ? [diagnostic, `  guide: ../../docs/guides/guide-${guide}.md`] : [diagnostic];
	});
	return textOf(["Checked 1 page.", "", ...diagnostics, "", `Warnings: ${codes.length}`]);
}

/** The 131 example outputs that each gain a link to a guide. */
const outputs = numbers(131).map((n, index) => ({
	...modified(`file_output_${n}`, `examples/case-${n}/expected.txt`, "sub_examples"),
	text: { base: outputText(index, false), head: outputText(index, true) },
}));

const linksOnAPage = 9;
/** How many pages, from the first, have one link more. */
const longerPages = 7;

/** The two pages that hold a rewritten link and one more edit, each with that edit. */
const nearMatches = new Map<string, (head: string) => string>([
	["file_page_012", (head) => head.replace("# Setting 012", "# Setting 012, in short")],
	["file_page_027", (head) => head.replace("index.md#term-4", "index.md?from=page-027#term-4")],
]);

/** One page's lines, with every link to the index at `index`. */
function pageText(n: string, links: number, index: string): string {
	const terms = Array.from(
		{ length: links },
		(_, term) => `- Uses [term ${term + 1}](${index}#term-${term + 1}).`,
	);
	return textOf([`# Setting ${n}`, "", ...terms]);
}

/** The 35 reference pages whose links to the index are rewritten, or nearly. */
const pages = numbers(35).map((n, index) => {
	const fileId = `file_page_${n}`;
	const links = index < longerPages ? linksOnAPage + 1 : linksOnAPage;
	const head = pageText(n, links, "./index.md");
	return {
		...modified(fileId, `docs/reference/page-${n}.md`, "sub_reference"),
		text: {
			base: pageText(n, links, "../index.md"),
			head: nearMatches.get(fileId)?.(head) ?? head,
		},
	};
});

const exactPages = pages.filter((page) => !nearMatches.has(page.fileId));

/**
 * Lantern, a fictional documentation project: a pull request of 340 files with two groups of
 * files that change the same way, and two files that nearly do.
 */
export const patterns: Case = {
	folder: "scale/patterns",
	snapshotId: "snap_patterns",
	comparisonId: "cmp_patterns",
	// It has no intent, as a pull request with an empty description does.
	pullRequest: {
		id: "pr_patterns",
		number: 415,
		title: "Link each warning to its guide",
		intent: "",
		author: "noor",
		openedAt: "2026-01-04T14:10:00Z",
		commitsUrl: "https://example.com/lantern/pull/415/commits",
	},
	commits: null,
	checks: [],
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
			ruleId: "insert-lines",
			ruleVersion: "1",
			// A diagnostic's code is the number of its guide, and its line is the other number.
			transformation: {
				kind: "insert-lines",
				after: [
					{ text: "warning L" },
					{ value: 0 },
					{ text: ": line " },
					{ value: 1 },
					{ text: " breaks this rule" },
				],
				lines: [[{ text: "  guide: ../../docs/guides/guide-" }, { value: 0 }, { text: ".md" }]],
			},
			// 178 occurrences: one for each diagnostic.
			matches: outputs.map(({ fileId }, index) => ({
				fileId,
				occurrences: index < doubleOutputs ? 2 : 1,
			})),
			exceptions: [],
		},
		{
			ruleId: "replace-text",
			ruleVersion: "1",
			transformation: {
				kind: "replace-text",
				from: "](../index.md#term-",
				to: "](./index.md#term-",
			},
			// 304 occurrences: one for each link.
			matches: exactPages.map(({ fileId }, index) => ({
				fileId,
				occurrences: index < longerPages ? linksOnAPage + 1 : linksOnAPage,
			})),
			exceptions: [...nearMatches.keys()].map((fileId) => ({
				fileId,
				reason: exceptionReasons.extra,
			})),
		},
	],
	reviewPaths: [
		{
			id: "path_guides",
			question: "Do the new links point at the right guide?",
			entryPointIds: ["file_output_001", "file_page_001"],
			testFileIds: [],
		},
	],
	marks: [
		{ fileId: "file_output_042", reviewerId: "user_1", reviewId: "rev_1", operationId: "op_1" },
	],
};
