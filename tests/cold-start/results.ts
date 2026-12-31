import type { Case } from "./cases";
import { summaryOf, TARGET_MS, verdictOf } from "./checks";

/** One cold run. Each time is in ms since the yes, and one that was never reached is left out. */
export interface Run {
	number: number;
	/** A sentence for each reason that the run doesn't count. */
	failures: Array<string>;
	linkMs?: number;
	/** When Chrome was up. */
	chromeMs?: number;
	mapMs?: number;
	patchMs?: number;
	usefulMs?: number;
	indexedMs?: number;
	sharedMs?: number;
	/** How long the command says its analysis took, which the clock is held to. */
	analysisMs?: number;
	paths?: "equal" | Array<string>;
	/** Git's renames that the page shows as a removed and an added path. */
	splitRenames?: Array<string>;
	patch?: "equal" | Array<string>;
	/** The answers for the review, its snapshot and its first patch. */
	access?: { reviewer: Array<number>; outsider: Array<number> };
	hosts: { command: Array<string>; page: Array<string> };
}

/** In ms. The text takes the place of a time that a failed run reaches. */
export type Summary = Record<"median" | "p95" | "slowest", number | "no value: a run failed">;
export type Verdict = "pass" | "fail" | "too few runs";

/** What the runs were played on. */
export interface Setting extends Pick<Case, "repository" | "pull" | "base" | "head"> {
	machine: string;
	system: string;
	browser: string;
	/** The commit, with `-dirty` when the checkout has changes. */
	mergemap: string;
	connection: string;
}

const cache = {
	cleared: [
		"Mergemap's data folder: a new one for each run, with only the file that says who is signed in",
		"The browser profile: a new one for each run",
		"The checkout: a new clone for each run",
		"The project on the service: a new one for each run, so it has no review of the pull request",
	],
	warm: [
		"The operating system's file cache, and with it the built command, the engine and Chrome's own files",
		"The service, which stays up between the runs",
		"The sign-in, which is made once before the first run",
	],
};

const moments = {
	start: 'The yes to "Share this review" is typed, before the analysis.',
	map: "The first frame in which the map's canvas has drawn something and at least one of its points is on the page.",
	patch: "The first frame in which the diff of the file that the page opened on has its lines.",
	useful: "The later of the map and the first patch.",
	indexed:
		"The command prints its analysis time: every file was read, the links were resolved and the snapshot was saved. For now the page opens only after it, so it always ends before the useful view.",
};

/** Everything a command records. */
export function resultsOf(setting: Setting, runs: Array<Run>) {
	const summary = (time: "usefulMs" | "indexedMs") =>
		summaryOf(runs.map((run) => (run.failures.length === 0 ? run[time] : undefined)));
	return {
		...setting,
		cache,
		moments,
		method: "nearest rank",
		runs,
		usefulView: summary("usefulMs"),
		fullIndexing: summary("indexedMs"),
		verdict: verdictOf(runs),
	};
}
export type Results = ReturnType<typeof resultsOf>;

const row = (cells: Array<string | number>): string => `| ${cells.join(" | ")} |`;
const items = (lines: Array<string>): Array<string> => lines.map((line) => `- ${line}`);

/** The same record for a person to read. */
export function markdownOf(results: Results): string {
	const { runs, usefulView, fullIndexing } = results;
	const summary = (name: string, { median, p95, slowest }: Summary) =>
		row([name, median, p95, slowest]);
	return `${[
		`# Cold start of ${results.repository} #${results.pull}: ${results.verdict}`,
		"",
		`The p95 of the useful view has to be under ${TARGET_MS} ms. Times are in ms since the yes.`,
		"",
		row(["Measure", "Median", "p95", "Slowest"]),
		row(["---", "---", "---", "---"]),
		summary("Useful view", usefulView),
		summary("Full indexing", fullIndexing),
		"",
		`Both come from ${runs.length} runs in a row, by the ${results.method}. A failed run counts as slower than any other.`,
		"",
		...items([
			`Base: ${results.base}`,
			`Head: ${results.head}`,
			`Machine: ${results.machine}`,
			`System: ${results.system}`,
			`Browser: ${results.browser}`,
			`Mergemap: ${results.mergemap}`,
			`Connection: ${results.connection}`,
		]),
		"",
		"## The moments",
		"",
		...items(Object.entries(results.moments).map(([name, text]) => `${name}: ${text}`)),
		"",
		"## Cleared for each run",
		"",
		...items(results.cache.cleared),
		"",
		"## Still warm",
		"",
		...items(results.cache.warm),
		"",
		"## Runs",
		"",
		row(["Run", "Indexed", "Link", "Chrome", "Map", "Patch", "Useful", "Shared", "Failures"]),
		row(Array.from({ length: 9 }, () => "---")),
		...runs.map((run) =>
			row([
				run.number,
				...[
					run.indexedMs,
					run.linkMs,
					run.chromeMs,
					run.mapMs,
					run.patchMs,
					run.usefulMs,
					run.sharedMs,
				].map((time) => time ?? "never"),
				// A failure can repeat what the command printed, and a cell is one line.
				run.failures
					.join(" ")
					.replaceAll(/\s+/g, " ")
					.replaceAll("|", String.raw`\|`) || "none",
			]),
		),
	].join("\n")}\n`;
}
