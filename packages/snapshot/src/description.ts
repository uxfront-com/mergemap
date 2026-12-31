/** The ID of the text before the first heading. No other ID can hold a colon. */
export const INTRO_ID = ":intro";

/** What a heading may end with to give its section an ID. */
const writtenId = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_ID_LENGTH = 200;

const FRONT_MATTER_FENCE = "---";
const HEADING = "## ";
const TITLE = "# ";

/** One part of a description, up to the next heading. */
export interface Section {
	id: string;
	text: string;
	/** The line it starts at, from 1. */
	line: number;
}

/** What a Markdown text describes. */
export interface Description {
	/** The keys of its front matter, or nothing when it has none. */
	frontMatter: ReadonlyMap<string, string> | undefined;
	/** The sections that have a text, in their order. */
	sections: Array<Section>;
	/** The lines of the headings that have a text and give no ID. */
	withoutId: Array<number>;
}

const isFence = (line: string | undefined): boolean => line?.trimEnd() === FRONT_MATTER_FENCE;
const isEmpty = (line: string | undefined): boolean => line?.trim() === "";

function withoutQuotes(value: string): string {
	const [quote = ""] = value;
	return value.length > 1 && `"'`.includes(quote) && value.endsWith(quote)
		? value.slice(1, -1)
		: value;
}

/** Reads each `key: value` line. It's the part of YAML a description needs, and no more. */
function readKeys(lines: Array<string>): Map<string, string> {
	return new Map(
		lines.flatMap((line) => {
			const colon = line.indexOf(":");
			return colon === -1
				? []
				: [[line.slice(0, colon).trimEnd(), withoutQuotes(line.slice(colon + 1).trim())] as const];
		}),
	);
}

const listItem = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
const codeFence = /^ {0,3}(`{3,}|~{3,})([^]*)$/;
const commentStart = /^ {0,3}<!--/;
const COMMENT_END = "-->";

/** The lines, from `start` on, that begin a section: none in a code fence or in a comment. */
function headingsIn(lines: Array<string>, start: number): Array<number> {
	const headings: Array<number> = [];
	/** What ends the block that is open: the marks of its fence, or the end of a comment. */
	let end: string | undefined;
	// A block that is indented under a list item ends with the item, so before any heading.
	let isInList = false;
	for (let index = start; index < lines.length; index += 1) {
		const line = lines[index] ?? "";
		const [, marks, rest = ""] = codeFence.exec(line) ?? [];
		if (end === COMMENT_END) {
			end = line.includes(COMMENT_END) ? undefined : end;
		} else if (end !== undefined) {
			end = marks?.startsWith(end) && isEmpty(rest) ? undefined : end;
		} else if (line.startsWith(HEADING)) {
			headings.push(index);
			isInList = false;
		} else {
			if (listItem.test(line)) {
				isInList = true;
			} else if (/^\S/.test(line)) {
				isInList = false;
			}
			// A backtick after the marks makes them code in a sentence.
			if (!isInList && marks !== undefined && !(marks.startsWith("`") && rest.includes("`"))) {
				end = marks;
			} else if (!isInList && commentStart.test(line) && !line.includes(COMMENT_END)) {
				end = COMMENT_END;
			}
		}
	}
	return headings;
}

/** The lines as one text, without the empty ones at both ends. */
function textOf(lines: Array<string>): string {
	const start = lines.findIndex((line) => !isEmpty(line));
	let end = lines.length;
	while (end > start && isEmpty(lines[end - 1])) {
		end -= 1;
	}
	return start === -1 ? "" : lines.slice(start, end).join("\n");
}

interface Heading {
	/** Nothing when neither the heading's end nor its words give one. */
	id: string | undefined;
	words: string;
}

/** A heading's words, and the ID it ends with or else the one its words make. */
function readHeading(heading: string): Heading {
	const mark = heading.endsWith("}") ? heading.lastIndexOf("{#") : -1;
	const written = heading.slice(mark + 2, -1);
	const isWritten = mark !== -1 && writtenId.test(written);
	const id = isWritten
		? written
		: heading
				.toLowerCase()
				.replaceAll(/[^\p{L}\p{N}_ -]/gu, "")
				.replaceAll(" ", "-");
	return {
		id: /[\p{L}\p{N}]/u.test(id) && id.length <= MAX_ID_LENGTH ? id : undefined,
		words: isWritten ? heading.slice(0, mark).trimEnd() : heading,
	};
}

/**
 * Reads a description line by line, in time that grows with its length and nothing else, since the
 * text comes from someone else's branch. No Markdown parser does that for every text.
 */
export function readDescription(source: string): Description {
	const lines = source.replace(/^\uFEFF/, "").split(/\r\n?|\n/);
	const close = isFence(lines[0])
		? lines.findIndex((line, index) => index > 0 && isFence(line))
		: -1;
	const frontMatter = close === -1 ? undefined : readKeys(lines.slice(1, close));

	const sections: Array<Section> = [];
	const withoutId: Array<number> = [];
	const start = close + 1;
	const headings = headingsIn(lines, start);
	const opening = lines.slice(start, headings[0]);
	const first = opening.findIndex((line) => !isEmpty(line));
	const introStart = opening[first]?.startsWith(TITLE) ? first + 1 : 0;
	const intro = textOf(opening.slice(introStart));
	if (intro !== "") {
		const line = opening.findIndex((it, index) => index >= introStart && !isEmpty(it));
		sections.push({ id: INTRO_ID, text: intro, line: start + line + 1 });
	}
	for (const [index, at] of headings.entries()) {
		const body = textOf(lines.slice(at + 1, headings[index + 1]));
		if (body === "") {
			continue;
		}
		const { id, words } = readHeading((lines[at] ?? "").slice(HEADING.length).trim());
		if (id === undefined) {
			withoutId.push(at + 1);
		} else {
			sections.push({ id, text: words === "" ? body : `${words}\n\n${body}`, line: at + 1 });
		}
	}
	return { frontMatter, sections, withoutId };
}
