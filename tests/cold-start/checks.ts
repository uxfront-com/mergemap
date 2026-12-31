import type { SnapshotManifest } from "../../packages/contracts/src";
import type { Case } from "./cases";
import type { Run, Summary, Verdict } from "./results";

// What decides whether a cold run counts, as plain functions. Each check gives a sentence for each
// problem, and none when there is none.

/** The time to a useful view that 95% of the runs have to stay under, in ms. */
export const TARGET_MS = 60_000;
/** The fewest runs that give a verdict. */
export const ENOUGH_RUNS = 20;
/** Half of the tenth of a second that the command rounds its own time to, in ms. */
const ROUNDING_MS = 50;
/** The one file a run's data folder starts with. It says who is signed in, and holds no review. */
export const SESSION_FILE = "session.json";

/** The value that a share of the values is at or under, by the nearest rank. */
function nearestRank(sorted: Array<number>, share: number): number {
	return sorted[Math.ceil(sorted.length * share) - 1] ?? Number.POSITIVE_INFINITY;
}

/** The median, the p95 and the slowest of some times, where `undefined` is a run that failed. */
export function summaryOf(times: Array<number | undefined>): Summary {
	// A failed run counts as slower than any other.
	const sorted = times.map((time) => time ?? Number.POSITIVE_INFINITY).sort((a, b) => a - b);
	const at = (share: number) => {
		const value = nearestRank(sorted, share);
		return Number.isFinite(value) ? value : "no value: a run failed";
	};
	return { median: at(0.5), p95: at(0.95), slowest: at(1) };
}

/** Whether the runs hold the target. */
export function verdictOf(runs: Array<Pick<Run, "failures" | "usefulMs">>): Verdict {
	if (runs.some(({ failures }) => failures.length > 0)) {
		return "fail";
	}
	if (runs.length < ENOUGH_RUNS) {
		return "too few runs";
	}
	const { p95 } = summaryOf(runs.map(({ usefulMs }) => usefulMs));
	return typeof p95 === "number" && p95 < TARGET_MS ? "pass" : "fail";
}

/** Holds the commits that a pull request compares to the pin's. */
export function pinProblems(
	{ repository, pull, base, head }: Case,
	found: Pick<Case, "base" | "head">,
): Array<string> {
	return Object.entries({ base, head }).flatMap(([side, pinned]) => {
		const there = side === "base" ? found.base : found.head;
		return there === pinned
			? []
			: [`The ${side} of ${repository} #${pull} is ${there}, and the pin is ${pinned}.`];
	});
}

/** Holds a run to a cold start, from the paths in its two folders. */
export function coldProblems(data: Array<string>, profile: Array<string>): Array<string> {
	return [
		...data.flatMap((path) =>
			path === SESSION_FILE ? [] : [`Mergemap's data folder already holds ${path}.`],
		),
		...(data.includes(SESSION_FILE) ? [] : ["Mergemap's data folder has no sign-in."]),
		...profile.map((path) => `The browser profile already holds ${path}.`),
	];
}

/** The time in what the command prints after `Analysis:`, in ms. Less than a tenth counts as 0. */
export function printedMs(text: string): number {
	if (text === "less than 0.1 s") {
		return 0;
	}
	const seconds = /^(\d+\.\d) s$/.exec(text)?.[1];
	if (seconds === undefined) {
		throw new Error(`The command printed an analysis time that isn't one: ${text}`);
	}
	return Math.round(Number(seconds) * 1000);
}

/** Holds the clock to the order of a run, and to the time that the command measured itself. */
export function clockProblems({
	linkMs,
	chromeMs,
	usefulMs,
	indexedMs,
	analysisMs,
}: Required<
	Pick<Run, "linkMs" | "chromeMs" | "usefulMs" | "indexedMs" | "analysisMs">
>): Array<string> {
	const problems: Array<string> = [];
	if (indexedMs < analysisMs - ROUNDING_MS) {
		problems.push(
			`The clock started late: it gives the analysis ${indexedMs} ms, and the command took ${analysisMs} ms.`,
		);
	}
	if (linkMs > chromeMs || chromeMs > usefulMs) {
		problems.push(
			`The link came at ${linkMs} ms, Chrome at ${chromeMs} ms and the useful view at ${usefulMs} ms, which isn't their order.`,
		);
	}
	return problems;
}

type ChangedFile = Pick<SnapshotManifest["files"][number], "status" | "oldPath" | "newPath">;

/** A file's changed paths, with a rename as its two, like `D old.ts` and `A new.ts`. */
export function pathsOf({ status, oldPath, newPath }: ChangedFile): Array<string> {
	switch (status) {
		case "renamed":
			return [`D ${oldPath}`, `A ${newPath}`];
		case "added":
			return [`A ${newPath}`];
		case "removed":
			return [`D ${oldPath}`];
		case "modified":
			return [`M ${newPath}`];
	}
}

/** Compares the changed paths that the page shows with Git's. */
export function pathProblems(shown: Array<string>, listed: Array<string>): Array<string> {
	const [there, wanted] = [new Set(shown), new Set(listed)];
	return [
		...listed.flatMap((path) => (there.has(path) ? [] : [`The page lacks ${path}.`])),
		...[...there].flatMap((path) =>
			wanted.has(path) ? [] : [`The page shows ${path}, which Git doesn't list.`],
		),
		...(shown.length === there.size ? [] : ["The page shows a path twice."]),
	];
}

/** A line of a diff: its number on each side, or nothing, then its sign and its text. */
export type Row = [oldNumber: string, newNumber: string, sign: string, text: string];

/** The lines of one file's diff, as `git diff` prints it. */
export function rowsOf(diff: string): Array<Row> {
	const rows: Array<Row> = [];
	let [old, next] = [0, 0];
	for (const line of diff.split("\n")) {
		const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
		const [sign, text] = [line.slice(0, 1), line.slice(1)];
		if (hunk !== null) {
			[old, next] = [Number(hunk[1]), Number(hunk[2])];
		} else if (old === 0 && next === 0) {
			// The lines before the first hunk name the file, and none is of its text.
		} else if (sign === " ") {
			rows.push([String(old++), String(next++), "", text]);
		} else if (sign === "-") {
			rows.push([String(old++), "", "-", text]);
		} else if (sign === "+") {
			rows.push(["", String(next++), "+", text]);
		}
	}
	return rows;
}

/** Compares the first patch on the page with Git's, line by line. */
export function patchProblems(shown: Array<Row>, wanted: Array<Row>): Array<string> {
	if (wanted.length === 0) {
		return ["Git has no line of the first patch to compare."];
	}
	const problems: Array<string> = [];
	if (shown.length !== wanted.length) {
		problems.push(`The page has ${shown.length} lines, and Git has ${wanted.length}.`);
	}
	const first = wanted.findIndex(
		(row, index) => JSON.stringify(row) !== JSON.stringify(shown[index]),
	);
	if (first !== -1) {
		const [there, here] = [shown[first], wanted[first]].map((row) => JSON.stringify(row));
		problems.push(`Line ${first + 1} on the page is ${there}, and Git has ${here}.`);
	}
	return problems;
}

/** Holds the answers for the review, its snapshot and its patch to who asked for them. */
export function accessProblems({ reviewer, outsider }: NonNullable<Run["access"]>): Array<string> {
	return [
		...(reviewer.every((status) => status === 200)
			? []
			: [`The reviewer got ${reviewer.join(", ")}, so a refusal of the outsider proves nothing.`]),
		...(outsider.every((status) => status === 404)
			? []
			: [`The outsider got ${outsider.join(", ")}, and has to be refused each time.`]),
	];
}

function reachProblems(who: string, reached: Array<string>, allowed: string): Array<string> {
	return reached.length === 0
		? [`No host of the ${who} was recorded, so nothing shows what it reached.`]
		: reached.flatMap((host) =>
				host === allowed ? [] : [`The ${who} reached ${host}, which a run doesn't need.`],
			);
}

/** Holds the hosts that were reached to those a run needs, and to at least one of each. */
export const hostProblems = (
	{ command, page }: Run["hosts"],
	{ service, app }: { service: string; app: string },
): Array<string> => [
	...reachProblems("command", command, service),
	...reachProblems("page", page, app),
];
