import type { Comparison, FileChange, Pattern } from "@mergemap/contracts";

import { manifestDigest, splitLines } from "./digest";
import { byCodePoint } from "./order";
import type { SourceProvider } from "./ports";

/** One place a rule applies in a file's old text. */
export interface RuleEdit {
	/** The first old line replaced, from 1. */
	startLine: number;
	/** How many old lines it replaces: 0 inserts before `startLine`. */
	count: number;
	/** The lines that replace them, each with its `\n`, as `splitLines` gives them. */
	lines: Array<string>;
}

/** A rule a pattern is matched by. A file matches only when the rule explains its whole change. */
export interface PatternRule {
	id: string;
	version: string;
	/** The rule's path, mode and status limits. */
	accepts(file: FileChange): boolean;
	/** Every place the rule applies in the old text. Each one is an occurrence. */
	edits(oldLines: Array<string>): Array<RuleEdit>;
}

/** Why a candidate stays out of a pattern's group, as a reviewer reads it. */
export const exceptionReasons = {
	incomplete: "The file's change isn't all here, so the rule can't be checked against it.",
	unexplained: "The rule finds nothing to change in this file.",
	partial: "The rule applies in a place this file's change leaves as it was.",
	extra: "The file has an edit the rule does not explain.",
	ambiguous: "More than one reading of the rules explains this file's change.",
} as const;

type Exception = keyof typeof exceptionReasons;
type Outcome = { occurrences: number } | { exception: Exception };

/** A file's old and new lines, or nothing when its change isn't all here. */
async function linesOf(
	file: FileChange,
	sources: SourceProvider,
): Promise<{ old: Array<string>; new: Array<string> } | undefined> {
	if (file.patch !== "complete" || file.coverage !== "complete") {
		return undefined;
	}
	// An added file has an empty old text, and a removed file an empty new one.
	const text = (blob: string | null) => (blob === null ? "" : sources.text(blob));
	const [oldText, newText] = await Promise.all([text(file.oldBlob), text(file.newBlob)]);
	return oldText === undefined || newText === undefined
		? undefined
		: { old: splitLines(oldText), new: splitLines(newText) };
}

/**
 * A rule's edits for a text in line order, or nothing when two of them overlap. An insert comes
 * before an edit that replaces the line it is inserted before.
 */
function orderedEdits(rule: PatternRule, oldLines: Array<string>): Array<RuleEdit> | undefined {
	const edits = [...rule.edits(oldLines)].sort(
		(a, b) => a.startLine - b.startLine || a.count - b.count,
	);
	let end = 1;
	for (const { startLine, count } of edits) {
		const inside =
			Number.isInteger(startLine) &&
			Number.isInteger(count) &&
			startLine >= 1 &&
			count >= 0 &&
			startLine + count <= oldLines.length + 1;
		if (!inside) {
			throw new RangeError(
				`Rule ${rule.id} gave an edit of ${count} lines at line ${startLine}, in a text of ${oldLines.length} lines.`,
			);
		}
		if (startLine < end) {
			return undefined;
		}
		end = startLine + count;
	}
	return edits;
}

/**
 * Walks the old and the new lines together, in one pass with no search. Outside an edit the two
 * lines must be equal. At an edit the new lines continue with the edit's lines, which counts it
 * applied, or else with the old lines it replaces.
 */
function explain(rule: PatternRule, oldLines: Array<string>, newLines: Array<string>): Outcome {
	const edits = orderedEdits(rule, oldLines);
	if (edits === undefined) {
		return { exception: "ambiguous" };
	}
	if (edits.length === 0) {
		return { exception: "unexplained" };
	}
	let oldIndex = 0;
	let newIndex = 0;
	let nextEdit = 0;
	let applied = 0;
	for (;;) {
		const edit = edits[nextEdit];
		if (edit !== undefined && edit.startLine - 1 === oldIndex) {
			nextEdit += 1;
			if (edit.lines.every((line, offset) => newLines[newIndex + offset] === line)) {
				newIndex += edit.lines.length;
				oldIndex += edit.count;
				applied += 1;
			}
			continue;
		}
		if (oldIndex === oldLines.length && newIndex === newLines.length) {
			return applied === edits.length ? { occurrences: applied } : { exception: "partial" };
		}
		if (oldIndex === oldLines.length || oldLines[oldIndex] !== newLines[newIndex]) {
			return { exception: "extra" };
		}
		oldIndex += 1;
		newIndex += 1;
	}
}

/**
 * Matches each rule against the files it accepts, and returns one pattern for each rule, in the
 * rules' order. Every candidate ends in `matches` or in `exceptions`. A match's new text is its
 * old text with every edit applied, byte for byte, so a changed final newline is an exception.
 *
 * @throws RangeError when a rule gives an edit outside the text it was given.
 */
export async function matchPatterns(
	comparison: Comparison,
	files: Array<FileChange>,
	rules: Array<PatternRule>,
	sources: SourceProvider,
): Promise<Array<Pattern>> {
	const tried = rules.map((rule) => ({
		rule,
		candidates: files
			.filter((file) => rule.accepts(file))
			.sort((a, b) => byCodePoint(a.fileId, b.fileId)),
	}));
	const lines = new Map<FileChange, Awaited<ReturnType<typeof linesOf>>>();
	for (const file of new Set(tried.flatMap(({ candidates }) => candidates))) {
		lines.set(file, await linesOf(file, sources));
	}
	const outcomes = tried.map(({ rule, candidates }) =>
		candidates.map((file) => {
			const text = lines.get(file);
			const outcome: Outcome =
				text === undefined ? { exception: "incomplete" } : explain(rule, text.old, text.new);
			return { fileId: file.fileId, outcome };
		}),
	);
	// A file two rules each explain in full belongs to neither group.
	const explainedBy = new Map<string, number>();
	for (const { fileId, outcome } of outcomes.flat()) {
		if ("occurrences" in outcome) {
			explainedBy.set(fileId, (explainedBy.get(fileId) ?? 0) + 1);
		}
	}

	return Promise.all(
		tried.map(async ({ rule, candidates }, index): Promise<Pattern> => {
			const pattern: Pattern = {
				id: `${comparison.id}/${rule.id}`,
				ruleId: rule.id,
				ruleVersion: rule.version,
				comparisonId: comparison.id,
				manifestDigest: await manifestDigest(rule.id, rule.version, comparison.id, candidates),
				candidates: candidates.map((file) => file.fileId),
				matches: [],
				exceptions: [],
			};
			for (const { fileId, outcome } of outcomes[index] ?? []) {
				if ("exception" in outcome) {
					pattern.exceptions.push({ fileId, reason: exceptionReasons[outcome.exception] });
				} else if ((explainedBy.get(fileId) ?? 0) > 1) {
					pattern.exceptions.push({ fileId, reason: exceptionReasons.ambiguous });
				} else {
					pattern.matches.push({ fileId, occurrences: outcome.occurrences });
				}
			}
			return pattern;
		}),
	);
}
