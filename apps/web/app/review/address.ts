import type { FileLine } from "@mergemap/review";

export type { FileLine };

/** The six tabs, by their names in an address, in the order they show. */
export const tabs = [
	"overview",
	"review-changes",
	"findings",
	"checks",
	"commits",
	"activity",
] as const;
export type Tab = (typeof tabs)[number];

/** How much around the selected file a behavior is read at. */
const scopes = ["system", "subsystem", "file"] as const;
export type Scope = (typeof scopes)[number];

/** What the navigator of Review changes lists. */
const views = ["plan", "patterns", "tree"] as const;
export type View = (typeof views)[number];

/** What an address selects in a review. Each ID is the contract's. */
export interface Selection {
	comparisonId?: string;
	/** An earlier comparison. Its head is then the base of what is open, in place of the real one. */
	since?: string;
	/** A system or a subsystem. It may come with a file, which stays the one that's open. */
	areaId?: string;
	fileId?: string;
	/** A line of the file. An address selects a line or an anchor, and never both. */
	line?: FileLine;
	scope: Scope;
	view: View;
	pathId?: string;
	patternId?: string;
	/** The ID of an evidence or a behavior change record. */
	anchorId?: string;
}

/** One place in the app. With no tab, its address opens Overview. */
export interface Address {
	reviewId: string;
	tab?: Tab;
	selection: Selection;
}

/** The parameters an address may have, in the order they're written. */
const parameters = [
	"comparison",
	"since",
	"area",
	"file",
	"line",
	"scope",
	"view",
	"path",
	"pattern",
	"anchor",
] as const;
export type Parameter = (typeof parameters)[number];

/** A part of an address that leads nowhere, and the message that names it. */
export interface Problem {
	part: "tab" | Parameter;
	message: string;
}

/** A parameter's values as a router reads them: a list when the address gives it more than once. */
export type Query = Record<string, string | null | undefined | Array<string | null>>;

/** An address as it was read, and each part of it that couldn't be. */
export interface ReadAddress {
	address: Address;
	problems: Array<Problem>;
}

/** An address as a router takes it. */
export interface WrittenAddress {
	path: string;
	query: Partial<Record<Parameter, string>>;
}

/** The tabs that older links name. The last two were the views now shown by the navigator's tree. */
const oldTabs = new Map<string, { tab: Tab; view?: View }>([
	["review", { tab: "review-changes" }],
	["unified-review", { tab: "review-changes" }],
	["files-changed", { tab: "review-changes", view: "tree" }],
	["behavior-review", { tab: "review-changes", view: "tree" }],
]);

const defaultScope: Scope = "file";
const defaultView = (patternId: string | undefined): View =>
	patternId === undefined ? "plan" : "patterns";

const oneOf = <T extends string>(names: ReadonlyArray<T>, value: string): T | undefined =>
	names.find((name) => name === value);

/** A line as an address writes it, like `new-89`. */
export const lineName = ({ side, number }: FileLine): string => `${side}-${number}`;

/** The line a name like `new-89` means, or nothing when it means none. */
function lineOf(name: string): FileLine | undefined {
	const [, side, digits] = /^(old|new)-([1-9]\d*)$/.exec(name) ?? [];
	const number = Number(digits);
	return (side === "old" || side === "new") && Number.isSafeInteger(number)
		? { side, number }
		: undefined;
}

/** The message for a value that names nothing in the review. */
export const missing = (kind: string, value: string): string =>
	`This review has no ${kind} “${value}”.`;

/** What to say about a part of a file that the review doesn't have. */
export function missingAt(part: "file" | "side" | "line", fileId: string, line?: FileLine): string {
	if (part === "side") {
		return `The file “${fileId}” has no text on that side.`;
	}
	return line !== undefined && part === "line"
		? missing("line", lineName(line))
		: missing("file", fileId);
}

/**
 * Reads an address, with every part that can't be read as a problem. It knows the names an address
 * may use, and not whether an ID is in the review.
 *
 * @param segment The part of the path after the review, which is empty for Overview.
 */
export function readAddress(reviewId: string, segment: string, query: Query): ReadAddress {
	const problems: Array<Problem> = [];
	const values: Partial<Record<Parameter, string>> = {};
	for (const parameter of parameters) {
		const given = [query[parameter]].flat().filter((value) => typeof value === "string");
		if (given.length > 1) {
			const named = given.map((value) => `“${value}”`).join(" and ");
			problems.push({
				part: parameter,
				message: `This address gives more than one ${parameter}: ${named}.`,
			});
		} else if (given[0] !== "") {
			values[parameter] = given[0];
		}
	}

	/** A value as one of the names it may be, or a problem. */
	const named = <T extends string>(
		part: Problem["part"],
		names: ReadonlyArray<T>,
		value: string | undefined,
	): T | undefined => {
		const name = value === undefined ? undefined : oneOf(names, value);
		if (value !== undefined && name === undefined) {
			problems.push({ part, message: missing(part, value) });
		}
		return name;
	};

	let line = values.line === undefined ? undefined : lineOf(values.line);
	if (values.line !== undefined && line === undefined) {
		problems.push({ part: "line", message: missing("line", values.line) });
	} else if (line !== undefined && values.anchor !== undefined) {
		problems.push({
			part: "line",
			message: `This address gives both the line “${values.line}” and the anchor “${values.anchor}”.`,
		});
		line = undefined;
	}

	const old = oldTabs.get(segment);
	const tab = old?.tab ?? named("tab", tabs, segment === "" ? "overview" : segment);
	const scope = named("scope", scopes, values.scope) ?? defaultScope;
	const view = named("view", views, values.view) ?? defaultView(values.pattern);
	return {
		address: {
			reviewId,
			tab,
			selection: {
				comparisonId: values.comparison,
				since: values.since,
				areaId: values.area,
				fileId: values.file,
				line,
				scope,
				view: old?.view ?? view,
				pathId: values.path,
				patternId: values.pattern,
				anchorId: values.anchor,
			},
		},
		problems,
	};
}

/**
 * Writes the one address of a place. It holds IDs, view names and a line's number only, and leaves out a scope or a
 * view that is the default.
 */
export function writeAddress({ reviewId, tab, selection }: Address): WrittenAddress {
	const values: Record<Parameter, string | undefined> = {
		comparison: selection.comparisonId,
		since: selection.since,
		area: selection.areaId,
		file: selection.fileId,
		line: selection.line && lineName(selection.line),
		scope: selection.scope === defaultScope ? undefined : selection.scope,
		view: selection.view === defaultView(selection.patternId) ? undefined : selection.view,
		path: selection.pathId,
		pattern: selection.patternId,
		anchor: selection.anchorId,
	};
	return {
		path: ["/reviews", encodeURIComponent(reviewId), tab ?? tabs[0]].join("/"),
		query: Object.fromEntries(
			parameters.flatMap((parameter) => {
				const value = values[parameter];
				return value === undefined ? [] : [[parameter, value]];
			}),
		),
	};
}
