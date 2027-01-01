import type { Pattern } from "@mergemap/contracts";

import { editText } from "./words";

/** The longest name that shows whole. */
const MAX_NAME = 60;
/** How much of a longer one comes before the part that sets it apart, and how long that part is. */
const MAX_START = 24;
const MAX_PART = 32;
/** How far before the first difference that part may start, to begin with a whole word. */
const MAX_BACK = 10;

/** What each rule did, for a group whose edit isn't in the review. */
const ruleNames = new Map([
	["replace-text", "Replaced text"],
	["insert-lines", "Added lines"],
]);

/** The first words of a text that fit, with a part of a long word that would leave little else. */
function firstWords(text: Array<string>, length: number): string {
	const end = text.lastIndexOf(" ", length);
	return text.slice(0, end > length / 2 ? end : length).join("");
}

/** How many characters two texts have in common from the start. */
function sharedStart(a: Array<string>, b: Array<string>): number {
	let at = 0;
	while (at < a.length && a[at] === b[at]) {
		at += 1;
	}
	return at;
}

/** A name that is too long to show whole, with the part around where it differs from another. */
function shortened(text: Array<string>, differsAt: number): string {
	const start = firstWords(text, MAX_START);
	// A text that another one only adds to differs at its end.
	const at = Math.min(differsAt, text.length - 1);
	const from = Math.max(text.lastIndexOf(" ", at) + 1, at - MAX_BACK);
	if (from <= MAX_START) {
		return `${text
			.slice(0, MAX_NAME - 1)
			.join("")
			.trimEnd()}…`;
	}
	const to = from + MAX_PART;
	const part = text.slice(from, to).join("").trimEnd();
	return `${start} …${part}${to < text.length ? "…" : ""}`;
}

/** The name of each edit. In order, the ones that share the most of their start are neighbors. */
function editNames(edits: Iterable<string>): Map<string, string> {
	const texts = [...new Set(edits)].sort().map((edit) => ({ edit, characters: [...edit] }));
	return new Map(
		texts.map(({ edit, characters }, index) => {
			const shared = [texts[index - 1], texts[index + 1]].map((other) =>
				other === undefined ? 0 : sharedStart(characters, other.characters),
			);
			const isWhole = characters.length <= MAX_NAME;
			return [edit, isWhole ? edit : shortened(characters, Math.max(...shared))];
		}),
	);
}

/**
 * What each group of a review goes by, by its ID. They're named together, so that each name shows
 * what sets it apart. One with no such part has its place in the list instead.
 */
export function groupNames(patterns: Array<Pattern>): Map<string, string> {
	const edits = new Map(
		patterns.flatMap(({ id, transformation }) =>
			// In one line, as the page shows it.
			transformation === undefined
				? []
				: [[id, editText(transformation).replaceAll(/\s+/g, " ")] as const],
		),
	);
	const short = editNames(edits.values());
	const names = patterns.map(({ id, ruleId }) => {
		const edit = edits.get(id);
		return edit === undefined ? undefined : (short.get(edit) ?? ruleId);
	});
	return new Map(
		patterns.map(({ id, ruleId }, index) => {
			const name = names[index];
			const isOnlyOne = name !== undefined && names.indexOf(name) === names.lastIndexOf(name);
			const place = `group ${index + 1}`;
			return [id, isOnlyOne ? name : `${name ?? ruleNames.get(ruleId) ?? ruleId}, ${place}`];
		}),
	);
}
