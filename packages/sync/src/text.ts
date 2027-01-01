import { holdsSource } from "./prose";

/** The most characters of each kind of text. A longer one is withheld before any pattern reads it. */
const limits = {
	name: 200,
	reference: 500,
	path: 4096,
	section: 200,
	behavior: 64 * 1024,
	/** The most the review API takes in one request. */
	reviewer: 256 * 1024,
};

/**
 * What each kind of secret looks like. They know shapes, so a token of an unknown provider with no
 * name beside it passes. Each repetition that could grow is bounded, so none takes long on a long
 * text.
 */
const secrets = {
	"holds-a-private-key": [/-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY/],
	"holds-an-access-token": [
		/\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_\w{40}|glpat-[\w-]{20}|npm_[A-Za-z0-9]{36}|xox[abeoprs]-[\w-]{10}|sk-[\w-]{20}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16}|(?:AKIA|ASIA)[A-Z0-9]{16}|AIza[\w-]{35}|eyJ[\w-]{10,300}\.eyJ[\w-]{10})/,
	],
	"holds-a-credential-in-an-address": [
		/\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s/:@]{0,200}:[^\s/@]{1,200}@/i,
	],
	"holds-an-authorization-header": [/\b(?:bearer|basic)\s{1,10}[\w.~+/=-]{20}/i],
	"holds-a-password": [
		/(?:pass(?:word|wd|phrase|code)|pwd)[\w-]{0,30}[*"'`\\\]]{0,4}\s{0,10}(?:[:=]{1,3}|\bis\b:?)[>*]{0,2}\s{0,10}[*"'`\\]{0,4}(?=[^\s"'`]{0,200}[\d!@#$%^&*])[^\s"'`]{6}/i,
		// The short name, which is also a part of other words, like "compass".
		/(?:(?<![A-Za-z])(?:pass|Pass|PASS)|[a-z0-9]Pass)["'`\\]{0,3}\s{0,10}[:=]{1,3}\s{0,10}["'`\\]{0,3}(?=[^\s"'`]{0,200}[\d!@#$%^&*])[^\s"'`]{6}/,
	],
	"holds-a-secret": [
		/(?:secret|token|api[_-]?key|(?:access|private|signing|encryption)[_-]?key|credential)[\w-]{0,30}[*"'`\\\]]{0,4}\s{0,10}(?:[:=]{1,3}|\bis\b:?)[>*]{0,2}\s{0,10}[*"'`\\]{0,4}(?=[^\s"'`]{0,200}[\d!@#$%^&*])(?=[^\s"'`]{0,200}[a-z])[^\s"'`]{8}/i,
	],
} satisfies Record<string, Array<RegExp>>;

export type SecretKind = keyof typeof secrets;

/** Why a reviewer's own text stays on the machine. It never repeats any of the text. */
export type TextProblem = "too-long" | SecretKind;

const kinds = Object.keys(secrets) as Array<SecretKind>;

// A reviewer also writes a secret in a sentence, like "the api key is" or "the password is" with the
// value after it. There the patterns above would take ordinary words for one, so the rules below read
// the value itself. What they let through:
// - A value of letters only that has fewer than 12, mixes cases, or ends as English words do.
// - A name in the plural or with more words after it, like "api keys are" or "api key for prod is".
// - Anything but `:`, `=`, "is" or a space between them, like a dash, "was" or the cells of a table.
// And a rare word of 12 letters or more is withheld after a name, like "coffeescript".

/** `:`, `=` or "is" between a name and its value, with the quotes and marks of Markdown around it. */
const link = String.raw`[*"'\x60\\\]]{0,4}\s{0,10}(?:[:=]{1,3}|\bis\b:?)[>*]{0,2}\s{0,10}[*"'\x60\\]{0,4}`;
/** Only a space between them, as in "token" with the value right after it. */
const gap = String.raw`[*"'\x60]{0,3}\s{1,10}[*"'\x60]{0,3}`;
/**
 * A name and the value after it. The value is only looked at, never taken, so that in "the password
 * is password" and a value, the second name is found too.
 */
const valueAfter = (name: string, between: string): RegExp =>
	new RegExp(String.raw`(?<![A-Za-z])${name}s?${between}(?=([^\s"'\x60]{6,200}))`, "gi");

/** The fewest characters of a value with a letter and a digit. */
const SHORTEST_MIXED = 8;
/** The same with only a space before it, where the next word of a sentence can stand. */
const SHORTEST_BARE = 16;
/** The fewest characters of a value that is one long word, or that has two numbers in it. */
const SHORTEST_LONG = 12;

/** Words with at most one number at an end, like `base64-encoded`, `AES-256-GCM` or `RSA-2048`. */
const compound =
	/^(?=[^\d]*\d+[^\d]*$)(?:[A-Za-z]*-)*[A-Za-z]{0,6}\d{1,4}[A-Za-z]{0,3}(?:-[A-Za-z]*)*$/;
/** How long English words end, and the last part of compounds like "alphanumerical" or "plaintext". */
const wordEnd =
	/(?:ed|ing|ly|able|ible|ive|al|ic|ous|ful|less|ary|ory|ent|ant|ions?|ments?|ness|ity|ism|ist|[ae]nce|ers?|ors?|ware|words?|ships?|ies|i[sz]ed?|wise|like|proof|where|text|es|ate|ures?|cy|ward|through|graphy|ics|[ae]nts|als|nds)$/i;

const isMixed = (value: string): boolean =>
	value.length >= SHORTEST_MIXED &&
	/\d/.test(value) &&
	/[a-z]/i.test(value) &&
	!compound.test(value);
/** A long word in one case that no English ending explains. */
const isUnknownWord = (value: string): boolean =>
	value.length >= SHORTEST_LONG &&
	/^(?:[a-z]+|[A-Z][a-z]+|[A-Z]+)$/.test(value) &&
	!wordEnd.test(value);
const hasTwoNumbers = (value: string): boolean => /\d[A-Za-z_-]*[A-Za-z][A-Za-z_-]*\d/.test(value);
const isBareValue = (value: string): boolean =>
	/^[\w-]+$/.test(value) &&
	((value.length >= SHORTEST_BARE && isMixed(value)) ||
		(value.length >= SHORTEST_LONG && hasTwoNumbers(value)));

/** A name with what can follow it, and which of the values there are secrets. */
type NamedRule = [pattern: RegExp, isSecret: (value: string) => boolean];

const rulesFor = (name: string): Array<NamedRule> => [
	[valueAfter(name, link), (value) => isMixed(value) || isUnknownWord(value)],
	[valueAfter(name, gap), isBareValue],
];
/** The names of each kind of secret. One of two words has a space, `_`, `-` or nothing in between. */
const namedRules = {
	"holds-a-password": rulesFor("(?:pass(?:word|wd|phrase|code)|pwd)"),
	"holds-a-secret": rulesFor(
		String.raw`(?:secret|token|credential|(?:api|access|private|signing|encryption|secret)[\s_-]{0,3}key)`,
	),
} satisfies Partial<Record<SecretKind, Array<NamedRule>>>;
const namedKinds = Object.keys(namedRules) as Array<keyof typeof namedRules>;

/** A value without the punctuation of the sentence around it. */
const trimmed = (value: string): string =>
	value.replace(/^[(*]+/, "").replace(/[.,:;!?)*\]…]+$/, "");

const namedSecretIn = (text: string): SecretKind | undefined =>
	namedKinds.find((kind) =>
		namedRules[kind].some(([pattern, isSecret]) =>
			[...text.matchAll(pattern)].some(([, value = ""]) => isSecret(trimmed(value))),
		),
	);

const secretIn = (text: string): SecretKind | undefined =>
	kinds.find((kind) => secrets[kind].some((pattern) => pattern.test(text))) ?? namedSecretIn(text);

/** Why a comment's or a decision's text can't be sent, or nothing when it can. */
export const reviewerTextProblem = (text: string): TextProblem | undefined =>
	text.length > limits.reviewer ? "too-long" : secretIn(text);

/** One bare name or module specifier: no space, quote, bracket or operator. */
const reference = /^(?=.*\p{L})[\p{L}\p{N}_$@./:#~?-]*[\p{L}\p{N}_$/-]$/u;
/** Spaces and simple punctuation, but no heading, `i++` or `i--`. */
const name = /^(?!#)(?!\S*(?:\+\+|--)$)[\p{L}\p{N}\p{M} &(),.'/:#+_@[\]-]+$/u;
/** The start of a statement in the languages Mergemap reads. */
const statement =
	/^\s*(?:import|from|export|if|else|elif|for|while|switch|case|match|return|yield|throw|raise|await|async|const|let|var|def|fn|func|function|class|struct|enum|impl|trait|interface|type|pub|use|mod|with|try|catch|finally|except|new|delete|package|namespace|using|print|echo|assert|del|goto|do|end)[\s:]/;
const call = /\w\(/;
/** The ID of a section, made of its heading or written after it. */
const section = /^[\p{L}\p{N}_.:-]+$/u;

/** What each kind of text looks like when it isn't a line of source. */
const shapes = {
	/** A path is a file's name in Git, which can be anything. */
	path: () => true,
	reference: (text: string) => reference.test(text),
	name: (text: string) => name.test(text) && !statement.test(text) && !call.test(text),
	section: (text: string) => section.test(text),
	/** A description, which is prose in Markdown. */
	behavior: (text: string) => !holdsSource(text),
};

export type TextKind = keyof typeof shapes;

/** Why a text of one of these kinds can't be sent, or nothing when it can. */
export function textProblem(
	kind: TextKind,
	text: string,
): "too-long" | "secret" | "shape" | undefined {
	if (text.length > limits[kind]) {
		return "too-long";
	}
	if (secretIn(text) !== undefined) {
		return "secret";
	}
	return shapes[kind](text) ? undefined : "shape";
}

/** Whether an ID or a version is one that Mergemap makes, so it holds no text of anybody's. */
export const isPlainId = (id: string): boolean => /^[\w.+:-]{1,200}$/.test(id);
