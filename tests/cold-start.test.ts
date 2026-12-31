import { existsSync, globSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { describe, expect, onTestFinished, test } from "vitest";

import type { SnapshotManifest } from "../packages/contracts/src";
import {
	createRepository,
	everyKindOfChange,
	temporaryFolder,
	useHome,
} from "../packages/git/src/test-support";
import { cases, readSettings } from "./cold-start/cases";
import {
	accessProblems,
	clockProblems,
	coldProblems,
	hostProblems,
	patchProblems,
	pathProblems,
	pathsOf,
	pinProblems,
	printedMs,
	rowsOf,
	summaryOf,
	verdictOf,
} from "./cold-start/checks";
import type { Row } from "./cold-start/checks";
import { markdownOf, resultsOf } from "./cold-start/results";
import type { Run, Setting } from "./cold-start/results";
import { changedPaths, checkOut, fetchSource, patchRows, renames } from "./cold-start/source";
import { openWorkplace } from "./cold-start/workplace";

// What decides whether a cold run counts. `pnpm run cold-start` plays the runs themselves.

const setting: Setting = {
	...cases.excalidraw,
	machine: "a machine",
	system: "a system",
	browser: "a browser",
	mergemap: "a commit",
	connection: "none",
};
const ran = (number: number, usefulMs: number): Run => ({
	number,
	failures: [],
	usefulMs,
	indexedMs: usefulMs / 2,
	hosts: { command: ["localhost"], page: ["127.0.0.1"] },
});
/** This many runs, the first of 1 ms and each a millisecond slower than the last. */
const runsOf = (count: number): Array<Run> =>
	Array.from({ length: count }, (_, index) => ran(index + 1, index + 1));

describe("C1: the settings", () => {
	const service = "http://localhost:4000";
	test("the defaults are 20 runs of the first case", () => {
		expect(readSettings({ MERGEMAP_SERVICE: `${service}/` })).toEqual({
			service,
			name: "excalidraw",
			pinned: cases.excalidraw,
			runs: 20,
			isRecording: false,
		});
	});
	test("a copy of the pull request keeps the commits of the pin", () => {
		const { pinned } = readSettings({
			MERGEMAP_SERVICE: service,
			MERGEMAP_COLD_REPOSITORY: "acme/copy",
			MERGEMAP_COLD_PULL: "3",
		});
		expect(pinned).toEqual({ ...cases.excalidraw, repository: "acme/copy", pull: 3 });
	});
	test("a missing service is asked for in a sentence", () => {
		expect(() => readSettings({})).toThrow(/^Set MERGEMAP_SERVICE to the address of the service/);
	});
	test.each([
		["MERGEMAP_SERVICE", { MERGEMAP_SERVICE: "nowhere" }],
		["MERGEMAP_COLD_RUNS", { MERGEMAP_COLD_RUNS: "0" }],
		["MERGEMAP_COLD_RUNS", { MERGEMAP_COLD_RUNS: "2.5" }],
		["MERGEMAP_COLD_RUNS", { MERGEMAP_COLD_RUNS: "many" }],
		["MERGEMAP_COLD_CASE", { MERGEMAP_COLD_CASE: "constructor" }],
		["MERGEMAP_COLD_PULL", { MERGEMAP_COLD_REPOSITORY: "acme/copy" }],
		["MERGEMAP_COLD_PULL", { MERGEMAP_COLD_REPOSITORY: "acme/copy", MERGEMAP_COLD_PULL: "x" }],
		["MERGEMAP_COLD_REPOSITORY", { MERGEMAP_COLD_REPOSITORY: "../up/x", MERGEMAP_COLD_PULL: "3" }],
	])("%s is named when it's wrong: %j", (name, env) => {
		expect(() => readSettings({ MERGEMAP_SERVICE: service, ...env })).toThrow(name);
	});
});

describe("C2: the pin", () => {
	test("another base and another head are each named", () => {
		const { base, head } = cases.excalidraw;
		expect(pinProblems(cases.excalidraw, { base, head })).toEqual([]);
		expect(pinProblems(cases.excalidraw, { base: head, head })).toEqual([
			`The base of excalidraw/excalidraw #6048 is ${head}, and the pin is ${base}.`,
		]);
		expect(pinProblems(cases.excalidraw, { base, head: base })).toEqual([
			`The head of excalidraw/excalidraw #6048 is ${base}, and the pin is ${head}.`,
		]);
	});
	test("the source stops when its pull request isn't the pin, also once it's fetched", () => {
		useHome();
		const there = createRepository();
		const base = there.commit({ "a.ts": "1\n" });
		const head = there.commit({ "a.ts": "2\n" }, base);
		const later = there.commit({ "b.ts": "3\n" }, base);
		there.git("update-ref", "refs/heads/main", later);
		there.git("update-ref", "refs/pull/7/head", head);
		const pinned = { repository: "acme/widgets", pull: 7, target: "main", base, head };
		const folder = join(temporaryFolder(), "source.git");
		for (const _ of ["fetched", "there already"]) {
			expect(() => fetchSource(folder, pinned, there.folder)).not.toThrow();
			expect(() => fetchSource(folder, { ...pinned, base: later }, there.folder)).toThrow(
				/The base of acme\/widgets #7 is/,
			);
			expect(() => fetchSource(folder, { ...pinned, head: later }, there.folder)).toThrow(
				/The head of acme\/widgets #7 is/,
			);
		}

		// Merged with its own commits, it's in its target, and still starts at the same commit.
		const merge = there.commit({ "a.ts": "2\n", "b.ts": "3\n" }, later, head);
		there.git("update-ref", "refs/heads/main", there.commit({ "a.ts": "4\n" }, merge));
		const merged = join(temporaryFolder(), "merged.git");
		expect(() => fetchSource(merged, pinned, there.folder)).not.toThrow();

		const checkout = join(temporaryFolder(), "checkout");
		checkOut(folder, checkout, pinned);
		const read = (...args: Array<string>) => there.git("-C", checkout, ...args);
		expect(read("rev-parse", "HEAD")).toBe(head);
		expect(read("rev-parse", "origin/HEAD")).toBe(base);
		expect(read("remote", "get-url", "origin")).toBe("https://github.com/acme/widgets.git");
		expect(read("status", "--porcelain")).toBe("");
		// It has files of its own, so nothing of the source is part of a run.
		const objects = globSync(join(checkout, ".git/objects/*/*"));
		expect(objects.map((path) => statSync(path).nlink)).toEqual(objects.map(() => 1));
		expect(objects).not.toEqual([]);
	});
});

test("C3: anything left of an earlier run fails the run", () => {
	expect(coldProblems(["session.json"], [])).toEqual([]);
	expect(coldProblems(["session.json", "account/index.sqlite"], [])).toEqual([
		"Mergemap's data folder already holds account/index.sqlite.",
	]);
	expect(coldProblems(["session.json"], ["Default/History"])).toEqual([
		"The browser profile already holds Default/History.",
	]);
	expect(coldProblems([], [])).toEqual(["Mergemap's data folder has no sign-in."]);
});

describe("C4: the clock", () => {
	const good = { indexedMs: 380, analysisMs: 400, linkMs: 385, chromeMs: 700, usefulMs: 720 };
	test("a clock that started after the analysis fails the run", () => {
		expect(clockProblems(good)).toEqual([]);
		// The command rounds to a tenth, so 350 ms can be printed as 0.4 s.
		expect(clockProblems({ ...good, indexedMs: 350 })).toEqual([]);
		expect(clockProblems({ ...good, indexedMs: 349 })).toEqual([
			"The clock started late: it gives the analysis 349 ms, and the command took 400 ms.",
		]);
	});
	test.each([{ linkMs: 701 }, { chromeMs: 721 }])("%j is out of order", (changed) => {
		expect(clockProblems({ ...good, ...changed })).toHaveLength(1);
	});
	test("the command's own time is read as it prints it", () => {
		expect(printedMs("0.4 s")).toBe(400);
		expect(printedMs("12.4 s")).toBe(12_400);
		expect(printedMs("less than 0.1 s")).toBe(0);
		expect(() => printedMs("soon")).toThrow("soon");
	});
});

describe("C5: the numbers", () => {
	test("each is a nearest rank, in any order of the runs", () => {
		const times = runsOf(20).map(({ usefulMs }) => usefulMs);
		expect(summaryOf([...times].reverse())).toEqual({ median: 10, p95: 19, slowest: 20 });
		expect(summaryOf([5])).toEqual({ median: 5, p95: 5, slowest: 5 });
	});
	test("a failed run stays in the list, and counts as slower than any other", () => {
		const none = "no value: a run failed";
		const runs = runsOf(20);
		// It was the fastest of all, and it failed.
		runs[0] = { ...ran(1, 1), failures: ["It failed."] };
		const one = resultsOf(setting, runs);
		expect(one.runs.map(({ number }) => number)).toEqual(runs.map(({ number }) => number));
		expect(one.usefulView).toEqual({ median: 11, p95: 20, slowest: none });
		expect(one.fullIndexing).toEqual({ median: 5.5, p95: 10, slowest: none });
		expect(one.verdict).toBe("fail");
		runs[1] = { ...ran(2, 2), failures: ["It failed too."] };
		expect(resultsOf(setting, runs).usefulView).toEqual({ median: 12, p95: none, slowest: none });
	});
	test("the page of results has a row for each run, with what failed on one line", () => {
		const runs = [ran(1, 700), { ...ran(2, 0), usefulMs: undefined, failures: ["a\nb | c"] }];
		const lines = markdownOf(resultsOf(setting, runs)).split("\n");
		expect(lines.filter((line) => /^\| [12] \|/.test(line))).toEqual([
			"| 1 | 350 | never | never | never | never | 700 | never | none |",
			String.raw`| 2 | 0 | never | never | never | never | never | never | a b \| c |`,
		]);
	});
});

test("C6: a p95 of 60 seconds fails, and a few runs give no verdict", () => {
	const at = (ms: number, count = 20) => verdictOf(Array.from({ length: count }, () => ran(1, ms)));
	expect(at(59_999)).toBe("pass");
	expect(at(60_000)).toBe("fail");
	expect(at(1, 19)).toBe("too few runs");
	// The one slow run of 20 is over the p95.
	expect(verdictOf([...runsOf(19), ran(20, 90_000)])).toBe("pass");
	expect(verdictOf([...runsOf(18), ran(19, 90_000), ran(20, 90_000)])).toBe("fail");
	expect(verdictOf([{ ...ran(1, 1), failures: ["It failed."] }])).toBe("fail");
});

/** The changed paths of one file, as the page has it. */
const file = (
	status: SnapshotManifest["files"][number]["status"],
	oldPath: string | null,
	newPath: string | null,
) => pathsOf({ status, oldPath, newPath });

describe("C8: the paths", () => {
	test("the page's paths equal Git's, and each one that is missing is named", () => {
		useHome();
		const { repository, base, head } = everyKindOfChange();
		const listed = changedPaths(repository.folder, { base, head });
		// What the page shows for the same change, with one rename kept whole and one as two paths.
		const shown = [
			...file("modified", "modified.txt", "modified.txt"),
			...file("removed", "removed.txt", null),
			...file("added", null, "added.txt"),
			...file("renamed", "moved/from.txt", "moved/to.txt"),
			...file("removed", "edited/from.txt", null),
			...file("added", null, "edited/to.txt"),
			...file("modified", "mode.sh", "mode.sh"),
			...file("modified", "image.bin", "image.bin"),
			...file("modified", "link", "link"),
			...file("modified", "becomes-link", "becomes-link"),
			...file("modified", "module", "module"),
			...file("added", null, "empty.txt"),
		];
		expect(pathProblems(shown, listed)).toEqual([]);
		for (const path of ["A added.txt", "D removed.txt", "D moved/from.txt", "M image.bin"]) {
			const others = shown.filter((other) => other !== path);
			expect(pathProblems(others, listed)).toEqual([`The page lacks ${path}.`]);
		}
		expect(renames(repository.folder, { base, head }).sort()).toEqual([
			"edited/from.txt > edited/to.txt",
			"moved/from.txt > moved/to.txt",
		]);
	});
	test("a path that Git doesn't list, or that is there twice, is named", () => {
		expect(pathProblems(["A a", "A b"], ["A a"])).toEqual([
			"The page shows A b, which Git doesn't list.",
		]);
		expect(pathProblems(["A a", "A a"], ["A a"])).toEqual(["The page shows a path twice."]);
	});
});

/** Five lines that stay, then the given ones. */
const text = (...changed: Array<string>) =>
	["one", "two", "three", "four", "five", ...changed].map((line) => `${line}\n`).join("");

describe("C9: the first patch", () => {
	test("another revision and one changed line each fail", () => {
		useHome();
		const repository = createRepository();
		const parent = repository.commit({ "a.ts": text("a") });
		const base = repository.commit({ "a.ts": text("b") }, parent);
		const head = repository.commit({ "a.ts": text("c", "-- d") }, base);
		const wanted = patchRows(repository.folder, { base, head }, ["a.ts"]);
		expect(wanted).toEqual([
			["3", "3", "", "three"],
			["4", "4", "", "four"],
			["5", "5", "", "five"],
			["6", "", "-", "b"],
			["", "6", "+", "c"],
			["", "7", "+", "-- d"],
		]);
		expect(patchProblems(wanted, wanted)).toEqual([]);

		const older = patchRows(repository.folder, { base: parent, head }, ["a.ts"]);
		expect(patchProblems(older, wanted)).toEqual([
			'Line 4 on the page is ["6","","-","a"], and Git has ["6","","-","b"].',
		]);
		const changed = wanted.map((row, index): Row => (index === 4 ? ["", "6", "+", "C"] : row));
		expect(patchProblems(changed, wanted)).toHaveLength(1);
		expect(patchProblems(wanted.slice(0, -1), wanted)[0]).toBe(
			"The page has 5 lines, and Git has 6.",
		);
		expect(patchProblems([...wanted, ["8", "8", "", ""]], wanted)).toHaveLength(1);
	});
	test("a file that was added starts at its first line, and no lines prove nothing", () => {
		expect(rowsOf("--- /dev/null\n+++ b/a\n@@ -0,0 +1,2 @@\n+x\n+\n\\ No newline\n")).toEqual([
			["", "1", "+", "x"],
			["", "2", "+", ""],
		]);
		expect(patchProblems([], [])).toHaveLength(1);
	});
});

test("C10: the outsider is refused each time, and the reviewer never", () => {
	const [reviewer, outsider] = [
		[200, 200, 200],
		[404, 404, 404],
	];
	expect(accessProblems({ reviewer, outsider })).toEqual([]);
	// Another refusal, like an ended sign-in or a broken service, says nothing of the workspace.
	for (const other of [200, 401, 403, 410, 500]) {
		expect(accessProblems({ reviewer, outsider: [404, other, 404] })).toEqual([
			`The outsider got 404, ${other}, 404, and has to be refused each time.`,
		]);
	}
	expect(accessProblems({ reviewer: [200, 204, 200], outsider })).toHaveLength(1);
});

test("C11: any other host fails the run, and so does an empty list", () => {
	const allowed = { service: "localhost", app: "127.0.0.1" };
	const hosts = { command: ["localhost"], page: ["127.0.0.1"] };
	expect(hostProblems(hosts, allowed)).toEqual([]);
	expect(hostProblems({ ...hosts, command: ["api.example.com", "localhost"] }, allowed)).toEqual([
		"The command reached api.example.com, which a run doesn't need.",
	]);
	expect(hostProblems({ ...hosts, page: ["127.0.0.1", "cdn.example.com"] }, allowed)).toEqual([
		"The page reached cdn.example.com, which a run doesn't need.",
	]);
	expect(hostProblems({ ...hosts, command: [] }, allowed)).toHaveLength(1);
	expect(hostProblems({ ...hosts, page: [] }, allowed)).toHaveLength(1);
});

describe("the workplace", () => {
	test("closing it ends what is still open, then removes the folder", async () => {
		const workplace = openWorkplace();
		onTestFinished(() => workplace.close());
		const ended: Array<string> = [];
		const endFirst = workplace.owns(() => void ended.push("first"));
		workplace.owns(async () => {
			await sleep(5);
			// A command still needs its folder while it ends.
			ended.push(existsSync(workplace.folder) ? "second" : "too late");
		});
		await endFirst();
		expect(ended).toEqual(["first"]);
		await Promise.all([workplace.close(), endFirst()]);
		expect(ended).toEqual(["first", "second"]);
		expect(existsSync(workplace.folder)).toBe(false);
	});
	test("one thing that can't end keeps nothing else", async () => {
		const workplace = openWorkplace();
		onTestFinished(() => rmSync(workplace.folder, { recursive: true, force: true }));
		const ended: Array<string> = [];
		workplace.owns(() => {
			throw new Error("It hangs.");
		});
		workplace.owns(() => void ended.push("the other"));
		await expect(workplace.close()).rejects.toThrow("It hangs.");
		expect(ended).toEqual(["the other"]);
		expect(existsSync(workplace.folder)).toBe(false);
	});
});
