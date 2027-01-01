// Tells prose from a line of source. It asks whether a line reads as prose, words with ordinary
// punctuation, and takes anything else for source: a rule that listed what code looks like would let
// through the code nobody thought of. Each repetition that could grow is bounded, so none takes long
// on a hostile text.

/** Words that start a statement. A line of prose never starts with one in lowercase. */
const statementWord =
	/^(?:import|export|elif|else|switch|return|yield|throw|raise|await|async|const|var|def|fn|func|function|struct|enum|impl|trait|pub|mod|try|catch|delete|namespace|echo|assert|del|goto|select|break|continue|pass|readonly)(?![\w-])/;
/** Words that start a statement or a sentence, so the rest of the line decides. */
const eitherWord =
	/^(?:from|if|for|while|case|match|let|class|interface|type|use|with|finally|except|new|package|using|print|do|end|public|private|protected|static|abstract|final|override|default)(?![\w-])/;
/** The fewest words of a sentence that starts with one of those, or that has no other sign of one. */
const SHORTEST_SENTENCE = 4;
const query =
	/^(?:select\s.{1,300}\sfrom|insert\s+into|delete\s+from|update\s+\S{1,200}\s+set|(?:create|alter|drop)\s+(?:table|index|view))\s/i;

/** Endings and shapes of code: `;`, `):`, a quoted value, `key: value`, an entry of a list. */
const codeShapes = [
	/;$/,
	/\)\s*:$/,
	/^["'“‘][^"'”’]*["'”’]\s*,?$/,
	// The same with an apostrophe inside.
	/^"[^"]*",$/,
	/^[a-z_]\w*:\s+\S+$/,
	/^\w+:\s.*,$/,
	/^\S+,$/,
	/^\.{3}\w/,
	/^\[.*\],?$/,
	/^\(.*\),$/,
	/^["'][^"']*["']\s*:/,
];

const isQuotedGroup = (text: string): boolean => /^\(.*\)$/.test(text) && /["']/.test(text);

/**
 * A word, a number, an address, a path or an emoji, with the punctuation around it. A sentence with
 * no spaces, as Japanese and Chinese have, is one of these too.
 */
const word =
	/^[("'“‘「[]{0,3}(?:https?:\/\/[^\s"'`<>{}]{1,2000}|C\+\+|\p{Extended_Pictographic}\uFE0F?|(?:[$€£#~](?=\d))?(?!\/\/)[./]{0,3}[\p{L}\p{N}][\p{L}\p{N}\p{M}'’./@:#_、。！？「」-]{0,300}(?:\(s\))?%?)[)"'”’\].,:;!?…]{0,5}$/u;
/** What stands between two words by itself. */
const joint = /^[-–—&…]$/;
/** A name as code writes it, like `isOpen`, `order.total` or `null`. */
const codeName = /[a-z\d][A-Z]|\w[._]\w|\b(?:null|undefined|nil|None|True|False)\b/;

/** A line without Markdown's own marks. A name in backticks becomes a word. */
const withoutMarkdown = (line: string): string =>
	line
		.replace(/^\s*(?:>\s?|#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d{1,9}[.)]\s+){0,4}/, "")
		.replace(/\s*\{#[\w.-]{1,200}\}\s*$/, "")
		.replaceAll(/`[\w$.@/-]{1,200}(?:\(\))?`/g, "Name")
		.replaceAll(/!?\[([^\]]{0,500})\]\([^)\s]{0,2000}\)/g, "$1")
		.replaceAll(/(\*{1,3})(?=\S)([^*]{0,1000}[^\s*])\1/g, "$2")
		.replaceAll(/(?<![\p{L}\p{N}_])(_{1,2})(?=\S)([^_]{0,1000}[^\s_])\1(?![\p{L}\p{N}_])/gu, "$2")
		.trim();

function isProse(text: string): boolean {
	if (text === "") {
		return true;
	}
	if (
		statementWord.test(text) ||
		query.test(text) ||
		codeShapes.some((shape) => shape.test(text)) ||
		isQuotedGroup(text)
	) {
		return false;
	}
	const words = text.split(" ");
	if (
		eitherWord.test(text) &&
		(words.length < SHORTEST_SENTENCE ||
			text.includes(":") ||
			/^\w+\s*\(/.test(text) ||
			/^from\s.*\simport\s/.test(text) ||
			codeName.test(text))
	) {
		return false;
	}
	return words.every((it) => word.test(it) || joint.test(it));
}

const isCell = (cell: string): boolean =>
	/^\s*(?::?-+:?|[\w-]*)\s*$/.test(cell) || isProse(withoutMarkdown(cell));

/**
 * A few lowercase words and nothing else, like `puts total` or `loop do`. Prose that short has a
 * capital, an end or a mark of Markdown. So a short last line with no full stop is withheld, while
 * `Puts total`, `puts total by name` and `- puts total` are still sent.
 */
const isBareFragment = (line: string): boolean =>
	/^\p{Ll}/u.test(line) &&
	!/^https?:\/\//.test(line) &&
	line.split(" ").length < SHORTEST_SENTENCE &&
	!/[.,:;!?…)"'”’]$/.test(line) &&
	withoutMarkdown(line) === line;

/** Whether a line of a description reads as source, and not as prose or as Markdown's own marks. */
function isSource(given: string): boolean {
	// One space for each run of them, since a pattern would try every part of a long one.
	const line = given.replaceAll(/\s+/g, " ").trim();
	if (/^(?:-{3,}|\*{3,}|={3,})$/.test(line)) {
		return false;
	}
	if (isBareFragment(line)) {
		return true;
	}
	const [, cells] = /^\|(.*)\|$/.exec(line) ?? [];
	return cells === undefined ? !isProse(withoutMarkdown(line)) : !cells.split("|").every(isCell);
}

/** Everything a reader or a tool may take for the end of a line. */
const lineEnd = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

/** Whether any line of a text reads as source. */
export const holdsSource = (text: string): boolean => text.split(lineEnd).some(isSource);
