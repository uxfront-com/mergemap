/** What a citation points at in a file: its lines, or the declaration of a name. */
export type CitedPart =
	| { kind: "lines"; startLine: number; endLine: number }
	| { kind: "name"; name: string };

/** A place that a description links to. */
export interface Place {
	/** From the root of the repository. */
	path: string;
	/** Nothing for a whole file. */
	part?: CitedPart;
}

/** A link of a description to a place in the repository, or why it can't lead to one. */
export type Citation = { written: string } & (
	| { place: Place }
	| { unclear: "outside" | "undecodable" }
);

const listMarker = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)/;
const containers = /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$)))*/;
const fence = /^[ \t]*(`{3,}|~{3,})([^]*)$/;
const indentedCode = /^(?: {4}| {0,3}\t)/;
const COMMENT_START = "<!--";
const COMMENT_END = "-->";

/** What is open at a line, and hides every link up to its end. */
type Hidden = { kind: "comment" } | { kind: "fence"; marks: string; within?: "list" | "quote" };

/**
 * The paragraphs of a text, without its code blocks and its comments. A list item and a heading
 * start one of their own, so a mark left open in one never reaches into the next.
 */
function* paragraphsOf(text: string): Generator<string> {
	let open: Array<string> = [];
	let hidden: Hidden | undefined;
	let isInList = false;
	const close = function* () {
		if (open.length > 0) {
			yield open.join("\n");
			open = [];
		}
	};
	for (const line of text.split("\n")) {
		const [marker = ""] = containers.exec(line) ?? [];
		const inner = line.slice(marker.length);
		const isBlank = inner.trim() === "";
		if (hidden?.kind === "comment") {
			hidden = line.includes(COMMENT_END) ? undefined : hidden;
			continue;
		}
		if (hidden !== undefined) {
			const { marks, within } = hidden;
			const isOver =
				(within === "list" && /^\S/.test(line)) ||
				(within === "quote" && !line.trimStart().startsWith(">"));
			if (!isOver) {
				const [, found, rest = ""] = fence.exec(inner) ?? [];
				hidden = found?.startsWith(marks) && rest.trim() === "" ? undefined : hidden;
				continue;
			}
			hidden = undefined;
		}
		const isItem = listMarker.test(line);
		if (isItem) {
			isInList = true;
		} else if (/^\S/.test(line)) {
			isInList = false;
		}
		const [, marks, rest = ""] = fence.exec(inner) ?? [];
		const isIndented = open.length === 0 && !isInList && indentedCode.test(line);
		if (isBlank) {
			yield* close();
		} else if (isIndented) {
			// A line of code, and the paragraph before it is over already.
		} else if (marks !== undefined && !(marks.startsWith("`") && rest.includes("`"))) {
			yield* close();
			const within = isInList ? "list" : marker.includes(">") ? "quote" : undefined;
			hidden = { kind: "fence", marks, within };
		} else if (inner.trimStart().startsWith(COMMENT_START)) {
			yield* close();
			hidden = inner.includes(COMMENT_END) ? undefined : { kind: "comment" };
		} else {
			const isHeading = /^ {0,3}#{1,6}[ \t]/.test(inner);
			if (isItem || isHeading) {
				yield* close();
			}
			open.push(line);
			if (isHeading) {
				yield* close();
			}
		}
	}
	yield* close();
}

/** How deep the parentheses of a link's target can go. It keeps a long text from being read twice. */
const MAX_PARENTHESES = 32;
const punctuation = /[!-/:-@[-`{-~]/;
const escaped = /\\([!-/:-@[-`{-~])/g;
const spaces = /[ \t]*(?:\n[ \t]*)?/y;
const titles = {
	'"': /"(?:[^"\\]|\\[^])*"/y,
	"'": /'(?:[^'\\]|\\[^])*'/y,
	"(": /\((?:[^()\\]|\\[^])*\)/y,
};
const startsTitle = (character: string): character is keyof typeof titles =>
	Object.hasOwn(titles, character);

/** Where a pattern ends in a text when it starts at a place, or nothing when it doesn't. */
function endOf(pattern: RegExp, text: string, at: number): number | undefined {
	pattern.lastIndex = at;
	return pattern.test(text) ? pattern.lastIndex : undefined;
}

/** Where a bare target ends: at a space or at the parenthesis that closes the link. */
function endOfBare(text: string, start: number): number | undefined {
	let depth = 0;
	let at = start;
	for (; at < text.length; at += 1) {
		const character = text[at] ?? "";
		if (character <= " ") {
			break;
		}
		if (character === "\\" && punctuation.test(text[at + 1] ?? "")) {
			at += 1;
		} else if (character === "(") {
			depth += 1;
			if (depth > MAX_PARENTHESES) {
				return undefined;
			}
		} else if (character === ")") {
			if (depth === 0) {
				break;
			}
			depth -= 1;
		}
	}
	return depth === 0 ? at : undefined;
}

/** Reads what follows a link's text, from after its `(`: the target, and a title or none. */
function readTarget(text: string, start: number): { target: string; end: number } | undefined {
	const from = endOf(spaces, text, start) ?? start;
	const isBracketed = text[from] === "<";
	const until = isBracketed ? endOf(/<(?:[^<>\n\\]|\\.)*>/y, text, from) : endOfBare(text, from);
	if (until === undefined) {
		return undefined;
	}
	const target = isBracketed ? text.slice(from + 1, until - 1) : text.slice(from, until);
	let end = endOf(spaces, text, until) ?? until;
	const opening = text[end] ?? "";
	if (end > until && startsTitle(opening)) {
		const titleEnd = endOf(titles[opening], text, end);
		if (titleEnd === undefined) {
			return undefined;
		}
		end = endOf(spaces, text, titleEnd) ?? titleEnd;
	}
	return text[end] === ")" ? { target, end: end + 1 } : undefined;
}

/** Finds the end of a code span by the length of its marks. It is asked in the text's order. */
function codeSpans(text: string): (length: number, after: number) => number | undefined {
	const runs = new Map<number, Array<number>>();
	for (const { 0: marks, index } of text.matchAll(/`+/g)) {
		const known = runs.get(marks.length) ?? [];
		runs.set(marks.length, known);
		known.push(index);
	}
	for (const starts of runs.values()) {
		starts.reverse();
	}
	return (length, after) => {
		const starts = runs.get(length) ?? [];
		while ((starts.at(-1) ?? Infinity) < after) {
			starts.pop();
		}
		const start = starts.at(-1);
		return start === undefined ? undefined : start + length;
	};
}

/** The targets of a paragraph's inline links, as they're written, in the order they end in. */
function* targetsIn(text: string): Generator<string> {
	if (!text.includes("](")) {
		return;
	}
	const closeOf = codeSpans(text);
	/** Whether each open bracket is an image's. */
	const brackets: Array<boolean> = [];
	/** The brackets below this one hold a link already, and a link holds no other. */
	let spent = 0;
	let hasCommentEnd = true;
	const marks = /\\|`+|!?\[|\]|<!--/g;
	for (let found = marks.exec(text); found !== null; found = marks.exec(text)) {
		const [mark] = found;
		const { index } = found;
		if (mark === "\\") {
			marks.lastIndex += punctuation.test(text[index + 1] ?? "") ? 1 : 0;
		} else if (mark.startsWith("`")) {
			marks.lastIndex = closeOf(mark.length, marks.lastIndex) ?? marks.lastIndex;
		} else if (mark === COMMENT_START) {
			const end: number = hasCommentEnd ? text.indexOf(COMMENT_END, index) : -1;
			hasCommentEnd = end !== -1;
			marks.lastIndex = end === -1 ? marks.lastIndex : end + COMMENT_END.length;
		} else if (mark !== "]") {
			brackets.push(mark.startsWith("!"));
		} else {
			const isImage = brackets.pop();
			const isSpent = brackets.length < spent;
			spent = Math.min(spent, brackets.length);
			if (isImage === undefined || (isSpent && !isImage) || text[index + 1] !== "(") {
				continue;
			}
			const link = readTarget(text, index + 2);
			if (link === undefined) {
				continue;
			}
			marks.lastIndex = link.end;
			if (!isImage) {
				spent = brackets.length;
				yield link.target;
			}
		}
	}
}

const scheme = /^[a-z][a-z0-9+.-]*:/i;
const linesPart = /^L(\d+)(?:-L(\d+))?$/;
const markdownFile = /\.(?:md|markdown)$/i;

function decoded(text: string): string | undefined {
	try {
		return decodeURIComponent(text);
	} catch {
		// A `%` that starts no escape, or bytes that aren't UTF-8.
		return undefined;
	}
}

/** The path a link leads to from the root, or nothing when it leaves the repository. */
function pathFrom(description: string, path: string): string | undefined {
	const names = path.startsWith("/") ? [] : description.split("/").slice(0, -1);
	for (const name of path.split("/")) {
		if (name === "..") {
			if (names.pop() === undefined) {
				return undefined;
			}
		} else if (name !== "" && name !== ".") {
			names.push(name);
		}
	}
	return names.join("/");
}

/** What a part of an address names in a file, or nothing for the whole of it. */
function partOf(path: string, fragment: string): CitedPart | undefined {
	const [, first, last = first] = linesPart.exec(fragment) ?? [];
	if (first !== undefined) {
		// GitHub takes the two in either order.
		const lines = [Number(first), Number(last)];
		return { kind: "lines", startLine: Math.min(...lines), endLine: Math.max(...lines) };
	}
	return fragment === "" || markdownFile.test(path) ? undefined : { kind: "name", name: fragment };
}

/** What a link of a description cites, or nothing when it isn't a citation. */
function readCitation(target: string, description: string): Citation | undefined {
	const address = target.replaceAll(escaped, "$1");
	const hash = address.indexOf("#");
	// A query says how a page shows a file, like GitHub's `?plain=1`.
	const [before = ""] = (hash === -1 ? address : address.slice(0, hash)).split("?");
	if (before === "" || before.startsWith("//") || scheme.test(address) || before.endsWith("/")) {
		return undefined;
	}
	const [path, fragment] = [before, hash === -1 ? "" : address.slice(hash + 1)].map(decoded);
	if (path === undefined || fragment === undefined) {
		return { written: target, unclear: "undecodable" };
	}
	const from = pathFrom(description, path);
	if (from === undefined) {
		return { written: target, unclear: "outside" };
	}
	const part = partOf(from, fragment);
	const isOwnHeading = from === description && fragment !== "" && part === undefined;
	return from === "" || isOwnHeading
		? undefined
		: { written: target, place: { path: from, ...(part && { part }) } };
}

/**
 * Finds the links of a description's text that cite a place in the repository, in time that grows
 * with the text's length and nothing else, since it comes from someone else's branch.
 *
 * A link is inline Markdown, and its path is relative to the description, or from the root when it
 * starts with `/`. A web address, a heading of the same document, an image, a folder's path with
 * its `/`, and whatever is in code or in a comment aren't citations.
 *
 * @param description The path of the description's own file, from the root.
 */
export function* citationsIn(text: string, description: string): Generator<Citation> {
	for (const paragraph of paragraphsOf(text)) {
		for (const target of targetsIn(paragraph)) {
			const citation = readCitation(target, description);
			if (citation !== undefined) {
				yield citation;
			}
		}
	}
}
