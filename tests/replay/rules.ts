import type { FileChange } from "../../packages/contracts/src/index";
import type { PatternRule, RuleEdit } from "../../packages/review/src/index";

// Each rule says what the pull request should have done to the old text. They share nothing with
// `tests/fixtures/patterns.ts`, which writes both texts, or a match would prove nothing.

/** A rule limits itself to modified files whose path it knows. */
const modifiedAt =
	(path: RegExp) =>
	(file: FileChange): boolean =>
		file.status === "modified" && path.test(file.newPath ?? "");

/** A link to its guide goes under each diagnostic of an example's output. */
const addGuideLink: PatternRule = {
	id: "add-guide-link",
	version: "1",
	accepts: modifiedAt(/^examples\/[^/]+\/expected\.txt$/),
	edits: (oldLines) =>
		oldLines.flatMap((line, index): Array<RuleEdit> => {
			const code = /^warning L(\d+):/.exec(line)?.[1];
			return code === undefined
				? []
				: [
						{
							startLine: index + 2,
							count: 0,
							lines: [`  guide: ../../docs/guides/guide-${code}.md\n`],
						},
					];
		}),
};

/** A reference page links to the index beside it, and no longer to the one above. */
const rewriteIndexLink: PatternRule = {
	id: "rewrite-index-link",
	version: "1",
	accepts: modifiedAt(/^docs\/reference\/[^/]+\.md$/),
	edits: (oldLines) =>
		oldLines.flatMap((line, index): Array<RuleEdit> => {
			const rewritten = line.replaceAll("](../index.md#", "](./index.md#");
			return rewritten === line ? [] : [{ startLine: index + 1, count: 1, lines: [rewritten] }];
		}),
};

export const rules = [addGuideLink, rewriteIndexLink];
