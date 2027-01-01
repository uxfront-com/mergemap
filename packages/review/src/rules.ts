import type {
	Comparison,
	FileChange,
	InsertLinesTransformation,
	LineForm,
	LinePart,
	Pattern,
	PatternTransformation,
	ReplaceTextTransformation,
} from "@mergemap/contracts";

import { byCodePoint } from "./order";
import { filePatch } from "./patch";
import { explain, matchRead, readFiles } from "./patterns";
import type { FileLines, PatternRule, ReadFiles, RuleEdit } from "./patterns";
import type { SourceProvider } from "./ports";

// The product's rules: two kinds of edit, whose details come from the comparison. This file only
// proposes those details. `patterns.ts` proves each file, so a bad proposal can miss a group and
// can't make a false one.

/** The fewest files that make a group. Below it, a reviewer gains nothing from one. */
const MIN_MATCHES = 3;
/** The most groups a review gets. More than that is no longer a short list to read. */
const MAX_GROUPS = 50;
/** How many proposals are tried in all, since each one is run over every file it came from. */
const MAX_PROPOSALS = 200;
/** How much of the edits nearly all of them are, which a shared context needs. */
const SHARED_CONTEXT = 0.9;
/** The longest line an edit is read from, in characters. A longer one was written by a tool. */
const MAX_LINE = 2000;
/**
 * The most parts of a line above that can vary. Each part of a new line is compared with every one
 * of them, and a reviewer can't read an edit with more.
 */
const MAX_VARYING = 20;

const withoutBreak = (line: string): string => (line.endsWith("\n") ? line.slice(0, -1) : line);

const isDigit = (char: string | undefined): boolean => char !== undefined && /^\p{N}$/u.test(char);
/** Whether a UTF-16 unit is part of a word. Half of a pair is, so that no pair is ever cut. */
const isInWord = (char: string): boolean => /^[\p{L}\p{M}\p{N}\p{Cs}_]$/u.test(char);

/** Whether a word starts or ends at a place in a line. `8.4.3` is one word. */
function isBoundary(line: string, index: number): boolean {
	const before = line[index - 1];
	const after = line[index];
	if (before === undefined || after === undefined) {
		return true;
	}
	if (after === ".") {
		return !(isDigit(before) && isDigit(line[index + 1]));
	}
	if (before === ".") {
		return !(isDigit(after) && isDigit(line[index - 2]));
	}
	return !(isInWord(before) && isInWord(after));
}

/** A line's words, and each character between them on its own. */
function wordsOf(line: string): Array<string> {
	const words: Array<string> = [];
	let start = 0;
	for (let index = 1; index <= line.length; index += 1) {
		if (isBoundary(line, index)) {
			words.push(line.slice(start, index));
			start = index;
		}
	}
	return words;
}

/** Replaces each whole occurrence of a text in a line, and counts them. */
function replaceWhole(line: string, { from, to }: ReplaceTextTransformation) {
	let replaced = "";
	let occurrences = 0;
	let copied = 0;
	let at = line.indexOf(from);
	while (at !== -1) {
		const end = at + from.length;
		const isWhole = isBoundary(line, at) && isBoundary(line, end);
		if (isWhole) {
			replaced += line.slice(copied, at) + to;
			copied = end;
			occurrences += 1;
		}
		at = line.indexOf(from, isWhole ? end : at + 1);
	}
	return { line: replaced + line.slice(copied), occurrences };
}

/** A line as its runs of letters, its runs of digits and what stands between them. */
const runsOf = (line: string): Array<string> => line.match(/\p{L}+|\p{N}+|[^\p{L}\p{N}]+/gu) ?? [];
const canVary = (run: string): boolean => /^[\p{L}\p{N}]/u.test(run);

/** The text of each varying part of a line, by its number, or nothing for a line of another form. */
function valuesIn(form: LineForm, line: string): Map<number, string> | undefined {
	const runs = runsOf(line);
	const values = new Map<number, string>();
	let at = 0;
	for (const part of form) {
		if ("text" in part) {
			for (const expected of runsOf(part.text)) {
				if (runs[at] !== expected) {
					return undefined;
				}
				at += 1;
			}
			continue;
		}
		const run = runs[at];
		if (run === undefined || !canVary(run) || (values.get(part.value) ?? run) !== run) {
			return undefined;
		}
		values.set(part.value, run);
		at += 1;
	}
	return at === runs.length ? values : undefined;
}

const longest = (texts: Array<string>): string =>
	texts.reduce((found, text) => (text.length > found.length ? text : found), "");

/** A kind's rule for one edit, and a text that each line it applies to has to hold. */
type MadeRule = PatternRule & { transformation: PatternTransformation; needle: string };

/**
 * Each kind's version. What a kind matches, or how it counts, is its behavior: a change to that
 * raises the version here, and adds a line to the list in `rules.test.ts`.
 */
export const ruleVersions: Record<PatternTransformation["kind"], string> = {
	"replace-text": "1",
	"insert-lines": "1",
};

function editsOf(transformation: PatternTransformation): Pick<MadeRule, "needle" | "edits"> {
	if (transformation.kind === "replace-text") {
		const { from: needle } = transformation;
		return {
			needle,
			edits: (oldLines) =>
				oldLines.flatMap((old, index): Array<RuleEdit> => {
					if (!old.includes(needle)) {
						return [];
					}
					const { line, occurrences } = replaceWhole(old, transformation);
					return occurrences === 0
						? []
						: [{ startLine: index + 1, count: 1, lines: [line], occurrences }];
				}),
		};
	}
	const { after, lines } = transformation;
	const needle = longest(after.map((part) => ("text" in part ? part.text : "")));
	return {
		needle,
		edits: (oldLines) =>
			oldLines.flatMap((old, index): Array<RuleEdit> => {
				const values = old.includes(needle) ? valuesIn(after, withoutBreak(old)) : undefined;
				if (values === undefined) {
					return [];
				}
				const textOf = (part: LinePart) =>
					"text" in part ? part.text : (values.get(part.value) ?? "");
				const added = lines.map((line) => `${line.map(textOf).join("")}\n`);
				return [{ startLine: index + 2, count: 0, lines: added }];
			}),
	};
}

/** The product's rule for one edit. */
export function ruleFor(
	transformation: PatternTransformation,
	accepts: PatternRule["accepts"] = () => true,
): MadeRule {
	const { kind } = transformation;
	return {
		id: kind,
		version: ruleVersions[kind],
		transformation,
		accepts,
		...editsOf(transformation),
	};
}

/** One replaced text in a line, as its words. The line's other words are its context. */
interface Replacement {
	words: Array<string>;
	start: number;
	end: number;
	to: string;
}

/** Lines that were added under another one. */
interface Insertion {
	above: string;
	lines: Array<string>;
}

/** What a file's patch does, as far as the two kinds can say it. */
interface FileEdits {
	file: FileChange;
	replacements: Array<Replacement>;
	insertions: Array<Insertion>;
}

/** What changed between the two forms of a line, without the words that both ends share. */
function replacementsIn(oldLine: string, newLine: string): Array<Replacement> {
	const words = wordsOf(oldLine);
	const newWords = wordsOf(newLine);
	const shortest = Math.min(words.length, newWords.length);
	let start = 0;
	while (start < shortest && words[start] === newWords[start]) {
		start += 1;
	}
	let tail = 0;
	while (tail < shortest - start && words.at(-1 - tail) === newWords.at(-1 - tail)) {
		tail += 1;
	}
	const end = words.length - tail;
	const to = newWords.slice(start, newWords.length - tail);
	const whole = { words, start, end, to: to.join("") };
	if (to.length !== end - start) {
		return [whole];
	}
	// One text that is replaced several times in the line is as many edits, and not one long one.
	const parts: Array<Replacement> = [];
	for (let index = start; index < end; index += 1) {
		const word = to[index - start] ?? "";
		const last = parts.at(-1);
		if (words[index] === word) {
			continue;
		}
		if (last?.end === index) {
			last.end += 1;
			last.to += word;
		} else {
			parts.push({ words, start: index, end: index + 1, to: word });
		}
	}
	return new Set(parts.map(keyOf)).size === 1 ? parts : [whole];
}

const replacedText = ({ words, start, end }: Replacement): string =>
	words.slice(start, end).join("");
const keyOf = (edit: Replacement): string => JSON.stringify([replacedText(edit), edit.to]);

const isShort = (line: string): boolean => line.length <= MAX_LINE;

/** Reads a file's edits from its patch. What neither kind can say is left out. */
async function editsIn(
	file: FileChange,
	comparisonId: string,
	sources: SourceProvider,
): Promise<FileEdits> {
	const edits: FileEdits = { file, replacements: [], insertions: [] };
	const { content } = await filePatch(file, comparisonId, sources);
	for (const { lines } of content.kind === "hunks" ? content.hunks : []) {
		let above: string | undefined;
		let removed: Array<string> = [];
		let added: Array<string> = [];
		const endBlock = () => {
			if (![...removed, ...added].every(isShort)) {
				return;
			}
			if (removed.length === added.length) {
				removed.forEach((line, index) =>
					edits.replacements.push(
						...replacementsIn(withoutBreak(line), withoutBreak(added[index] ?? "")),
					),
				);
			} else if (removed.length === 0 && above !== undefined && isShort(above)) {
				edits.insertions.push({ above: withoutBreak(above), lines: added.map(withoutBreak) });
			}
		};
		for (const { kind, text } of lines) {
			if (kind === "removed") {
				removed.push(text);
			} else if (kind === "added") {
				added.push(text);
			} else {
				endBlock();
				above = text;
				[removed, added] = [[], []];
			}
		}
		endBlock();
	}
	return edits;
}

/** What is most common among some texts, and how common. The first by code point wins a tie. */
function mostCommon(texts: Iterable<string>): { text: string; count: number } {
	const counts = new Map<string, number>();
	for (const text of texts) {
		counts.set(text, (counts.get(text) ?? 0) + 1);
	}
	let found = { text: "", count: 0 };
	for (const [text, count] of counts) {
		if (count > found.count || (count === found.count && byCodePoint(text, found.text) < 0)) {
			found = { text, count };
		}
	}
	return found;
}

/** The replacement as a transformation, with some of the words on each side of it. */
function widened(
	{ words, start, end, to }: Replacement,
	left: number,
	right: number,
): ReplaceTextTransformation {
	const [first, last] = [Math.max(0, start - left), Math.min(words.length, end + right)];
	const [before, after] = [words.slice(first, start), words.slice(end, last)];
	return {
		kind: "replace-text",
		from: words.slice(first, last).join(""),
		to: [...before, to, ...after].join(""),
	};
}

/** The replacement with the longest context that nearly all of the edits share. */
function withSharedContext(edits: Array<Replacement>): ReplaceTextTransformation | undefined {
	const needed = edits.length * SHARED_CONTEXT;
	let agreeing = edits;
	/** How many words on one side are shared, walking away from the replaced text. */
	const reach = (wordAt: (edit: Replacement, distance: number) => string | undefined): number => {
		for (let distance = 0; ; distance += 1) {
			const { text, count } = mostCommon(agreeing.flatMap((edit) => wordAt(edit, distance) ?? []));
			if (count === 0 || count < needed) {
				return distance;
			}
			agreeing = agreeing.filter((edit) => wordAt(edit, distance) === text);
		}
	};
	const left = reach(({ words, start }, distance) => words[start - 1 - distance]);
	const right = reach(({ words, end }, distance) => words[end + distance]);
	const [first] = agreeing;
	return first && widened(first, left, right);
}

/** The edits that are alike before their details are settled, and the files they are in. */
interface Bucket {
	key: string;
	files: Set<FileChange>;
	/** The details to try, each with the files that could match. */
	proposals(): Array<{ transformation: PatternTransformation; files: Set<FileChange> }>;
}

/** An edit and the file it is in. */
type In<T> = { file: FileChange; edit: T };

/** Groups some edits by a key, and leaves out what too few files have. The most files come first. */
function grouped<T>(edits: Array<In<T>>, keyOfEdit: (edit: T) => string) {
	const groups = new Map<string, { files: Set<FileChange>; edits: Array<In<T>> }>();
	for (const given of edits) {
		const key = keyOfEdit(given.edit);
		const group = groups.get(key) ?? { files: new Set(), edits: [] };
		group.files.add(given.file);
		group.edits.push(given);
		groups.set(key, group);
	}
	return [...groups]
		.flatMap(([key, group]) => (group.files.size < MIN_MATCHES ? [] : [{ key, ...group }]))
		.sort((a, b) => b.files.size - a.files.size || byCodePoint(a.key, b.key));
}

function replacementBuckets(read: Array<FileEdits>): Array<Bucket> {
	const all = read.flatMap(({ file, replacements }) =>
		replacements.map((edit) => ({ file, edit })),
	);
	return grouped(all, keyOf).map(({ key, files, edits }) => ({
		key: `replace-text ${key}`,
		files,
		proposals() {
			const [first] = edits;
			const shared = withSharedContext(edits.map(({ edit }) => edit));
			const near = grouped(edits, ({ words, start, end }) =>
				JSON.stringify([words[start - 1], words[end]]),
			);
			return [
				...(shared ? [{ transformation: shared, files }] : []),
				...(first ? [{ transformation: widened(first.edit, 0, 0), files }] : []),
				...near.flatMap(({ files: some, edits: [given] }) =>
					given ? [{ transformation: widened(given.edit, 1, 1), files: some }] : [],
				),
			].filter(({ transformation: { from } }) => from !== "");
		},
	}));
}

/** An insertion's lines as their runs: the one above, then the new ones. */
const runsIn = ({ above, lines }: Insertion): Array<Array<string>> => [above, ...lines].map(runsOf);

/** What insertions of one shape have in common: each run that can vary gives way to its class. */
const shapeOf = (edit: Insertion): string =>
	JSON.stringify(
		runsIn(edit).map((runs) => runs.map((run) => (canVary(run) ? (isDigit(run[0]) ? 1 : 0) : run))),
	);

/** Puts neighboring fixed texts together. */
function joined(parts: LineForm): LineForm {
	const result: LineForm = [];
	for (const part of parts) {
		const last = result.at(-1);
		if (last !== undefined && "text" in last && "text" in part) {
			result[result.length - 1] = { text: last.text + part.text };
		} else {
			result.push(part);
		}
	}
	return result;
}

/** A part of a new line, and how many insertions have it. */
interface AgreedPart {
	part: LinePart;
	count: number;
}

/**
 * The form of some insertions of one shape. A new line's part is what more than half of them agree
 * on, so one wrong file stays an exception. Nothing when there's a part they don't agree on.
 *
 * @param share How much of them has to share a text of the line above for it to be fixed. The
 * other texts there vary.
 */
function insertionOf(
	edits: Array<Insertion>,
	share: number,
): InsertLinesTransformation | undefined {
	const all = edits.map(runsIn);
	const [[aboveRuns = [], ...newLines] = []] = all;
	const isMost = (count: number) => count > all.length / 2;
	const commonAt = (line: number, at: number) =>
		mostCommon(all.map((runs) => runs[line]?.[at] ?? ""));

	/** Where each varying part of the line above is, by its number. */
	const varying: Array<number> = [];
	const after = aboveRuns.map((_, at): LinePart => {
		const { text, count } = commonAt(0, at);
		const isFixed = isMost(count) && count >= all.length * share;
		return isFixed ? { text } : { value: varying.push(at) - 1 };
	});
	if (varying.length > MAX_VARYING) {
		return undefined;
	}
	const lines: Array<LineForm> = [];
	for (const [index, runs] of newLines.entries()) {
		const line: LineForm = [];
		for (const at of runs.keys()) {
			const { text, count } = commonAt(index + 1, at);
			let best: AgreedPart = { part: { text }, count };
			for (const [value, from] of varying.entries()) {
				const same = all.filter((given) => given[index + 1]?.[at] === given[0]?.[from]).length;
				// On a tie it repeats the line above, which holds for more lines than one text does.
				if (same >= best.count && !("value" in best.part && same === best.count)) {
					best = { part: { value }, count: same };
				}
			}
			if (!isMost(best.count)) {
				return undefined;
			}
			line.push(best.part);
		}
		lines.push(joined(line));
	}
	return { kind: "insert-lines", after: joined(after), lines };
}

const insertionBuckets = (read: Array<FileEdits>): Array<Bucket> =>
	grouped(
		read.flatMap(({ file, insertions }) => insertions.map((edit) => ({ file, edit }))),
		shapeOf,
	).map(({ key, files, edits }) => ({
		key: `insert-lines ${key}`,
		files,
		proposals() {
			const given = edits.map(({ edit }) => edit);
			return [SHARED_CONTEXT, 0].flatMap((share) => {
				const transformation = insertionOf(given, share);
				return transformation ? [{ transformation, files }] : [];
			});
		},
	}));

/** How much of a line an edit names. Of two that match the same files, the one that names more. */
const textWidth = (transformation: PatternTransformation): number =>
	transformation.kind === "replace-text"
		? transformation.from.length
		: transformation.after.reduce((sum, part) => sum + ("text" in part ? part.text.length : 0), 0);

const isExplained = (rule: PatternRule, file: FileChange, lines: FileLines | undefined): boolean =>
	"occurrences" in explain(rule, file, lines);

/** What a path's extension is, or its name when it has none. */
function extensionOf({ oldPath, newPath }: FileChange): string {
	const name = (newPath ?? oldPath ?? "").split("/").at(-1) ?? "";
	return name.slice(name.lastIndexOf(".") + 1);
}

/** The best details of a bucket so far, if any were good enough. */
interface Best {
	transformation?: PatternTransformation;
	matches: number;
}

/** A rule that was kept, and how many files are in its group. */
interface Kept {
	rule: PatternRule;
	matches: number;
}

/**
 * Settles which files a rule lists: those whose old text has a place for it, and those that nobody
 * can read but that look like a match. Its matches join `taken`.
 */
function keep(
	transformation: PatternTransformation,
	read: ReadFiles,
	taken: Set<FileChange>,
): Kept {
	const listed = new Set<FileChange>();
	const rule = ruleFor(transformation, (file) => listed.has(file));
	const matched: Array<FileChange> = [];
	for (const [file, lines] of read) {
		if (lines === undefined || rule.edits(lines.old).length === 0) {
			continue;
		}
		const isMatch = isExplained(rule, file, lines);
		// A file that an earlier group explains is in that one, and no near-match of this one.
		if (isMatch && taken.has(file)) {
			continue;
		}
		listed.add(file);
		if (isMatch) {
			matched.push(file);
		}
	}
	const extensions = new Set(matched.map(extensionOf));
	for (const [file, lines] of read) {
		if (lines === undefined && extensions.has(extensionOf(file))) {
			listed.add(file);
		}
	}
	for (const file of matched) {
		taken.add(file);
	}
	return { rule, matches: matched.length };
}

/**
 * Finds the edits that repeat across a comparison's files, and gives a pattern for each: the files
 * whose whole change is that edit, and every near-match with its reason. A file is in one group at
 * most. The order of `files` changes nothing.
 *
 * It doesn't find a file with two kinds of repeated edit, removed lines, lines added at the very
 * top, or added and removed files. Each of those stays out of every group.
 *
 * @returns The largest group first.
 */
export async function findPatterns(
	comparison: Comparison,
	files: Array<FileChange>,
	sources: SourceProvider,
): Promise<Array<Pattern>> {
	// A file with no old text has no place for an edit.
	const withOldText = files.filter(({ oldBlob }) => oldBlob !== null);
	const read = await readFiles(withOldText, sources);
	const edited: Array<FileEdits> = [];
	for (const [file, lines] of read) {
		if (lines !== undefined && (file.status === "modified" || file.status === "renamed")) {
			edited.push(await editsIn(file, comparison.id, sources));
		}
	}

	const taken = new Set<FileChange>();
	const kept: Array<Kept> = [];
	/** The details too few files match. Fewer are left each time, so they aren't tried again. */
	const refused = new Set<string>();
	let tries = 0;
	const matchesOf = (transformation: PatternTransformation, given: Set<FileChange>): number => {
		const rule = ruleFor(transformation);
		return [...given].filter((file) => !taken.has(file) && isExplained(rule, file, read.get(file)))
			.length;
	};
	/** The details of a bucket that match the most files, and the widest of those. */
	const bestOf = (bucket: Bucket): PatternTransformation | undefined => {
		let best: Best = { matches: MIN_MATCHES - 1 };
		for (const { transformation, files: given } of bucket.proposals()) {
			const key = JSON.stringify(transformation);
			if (refused.has(key) || given.size < best.matches || tries === MAX_PROPOSALS) {
				continue;
			}
			tries += 1;
			const matches = matchesOf(transformation, given);
			if (matches < MIN_MATCHES) {
				refused.add(key);
			} else if (
				matches > best.matches ||
				(matches === best.matches &&
					textWidth(transformation) > textWidth(best.transformation ?? transformation))
			) {
				best = { transformation, matches };
			}
		}
		return best.transformation;
	};

	// The files that one round leaves over can still share an edit of their own.
	for (let before = -1; before < kept.length;) {
		before = kept.length;
		const left = edited.filter(({ file }) => !taken.has(file));
		const buckets = [...replacementBuckets(left), ...insertionBuckets(left)].sort(
			(a, b) => b.files.size - a.files.size || byCodePoint(a.key, b.key),
		);
		for (const bucket of buckets) {
			if (kept.length === MAX_GROUPS || tries === MAX_PROPOSALS) {
				break;
			}
			const transformation = bestOf(bucket);
			if (transformation !== undefined) {
				kept.push(keep(transformation, read, taken));
			}
		}
	}

	const jsonOf = ({ rule }: Kept): string => JSON.stringify(rule.transformation);
	kept.sort((a, b) => b.matches - a.matches || byCodePoint(jsonOf(a), jsonOf(b)));
	return matchRead(
		comparison,
		read,
		kept.map(({ rule }) => rule),
	);
}
