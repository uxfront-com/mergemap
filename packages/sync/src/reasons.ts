// Which reasons for a limited analysis may leave the machine. A reason is free text that can quote the
// source, so only one made of nothing but the sentences below does. They are Mergemap's own and hold
// nothing of a repository. An unknown one stays, so a sentence missing here costs a reason, and never
// leaks.

/** The sentences with no part that changes, by what writes them. */
export const fixedSentences = {
	engine: [
		"No adapter reads this file.",
		"This file is binary.",
		"This file is too large to read.",
		"This file's text isn't available.",
		"No adapter reads this root.",
		"No adapter reports this capability.",
		"The engine runs no checks.",
		"Something in this file has a name that is too long to report.",
		"A dependency of this file is too long to report.",
		// The name of an adapter is spelled out, since an open one could hold any text.
		'The adapter "typescript" failed on this file.',
		'The adapter "typescript" failed to link this side\'s files.',
		'The adapter "typescript" doesn\'t say how far it got.',
		'The adapter "python" failed on this file.',
		'The adapter "python" failed to link this side\'s files.',
		'The adapter "python" doesn\'t say how far it got.',
	],
	snapshot: ["The analysis didn't cover this file."],
	typescript: [
		"It isn't valid JSON.",
		"Links from JSON files aren't read.",
		"The parser couldn't read part of this file.",
		"It has a script in a language this adapter doesn't read.",
		"Part of this file couldn't be read, so it may import more.",
	],
	python: [
		"It isn't valid TOML.",
		"Links from TOML files aren't read.",
		"The parser couldn't read part of this file.",
		"Part of this file couldn't be read, so it may import more.",
	],
	http: [
		"The HTTP detector failed.",
		"It uses an HTTP library that isn't read.",
		"It may have HTTP calls or routes that aren't read.",
		"An API specification couldn't be read, so its links are unknown.",
		"It isn't a valid API specification.",
		"Its version of OpenAPI isn't read.",
		"Some of its paths are in other documents.",
	],
};

/** The sentences that start with a count. The Python ones name their files, and the HTTP ones a call
 * or a route. */
const countedSentences = [
	String.raw`unresolved references?(?: in Python files)?\.`,
	String.raw`(?:import(?: in Python files)? is|imports(?: in Python files)? are) only known at run time\.`,
	String.raw`HTTP (?:call is|calls are|route is|routes are) only known at run time\.`,
	String.raw`HTTP (?:call has|calls have) no handler that was read\.`,
	String.raw`HTTP (?:call matches|calls match) (?:no route that was read|too many routes to list)\.`,
	String.raw`HTTP (?:route has|routes have) no caller that was found\.`,
	String.raw`HTTP routes? may have callers that aren't listed\.`,
	String.raw`(?:Python )?files? (?:couldn't be read|could only be read in part)(?:, so there may be more imports)?\.`,
].map((rest) => String.raw`\d{1,10} ${rest}`);

// Each is in the pattern once. With two ways to read it, a long reason would take for ever.
const sentence = `(?:${[
	...[...new Set(Object.values(fixedSentences).flat())].map((text) =>
		text.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`),
	),
	...countedSentences,
].join("|")})`;
const sentences = `${sentence}(?: ${sentence})*`;
/** The engine joins its sentences with a space, and a snapshot names the side they're about. */
const ownReason = new RegExp(
	`^(?:${sentences}|Base: ${sentences}(?: Head: ${sentences})?|Head: ${sentences})$`,
);

/** Whether a reason is made only of sentences that Mergemap writes. */
export const isOwnReason = (reason: string): boolean => ownReason.test(reason);
