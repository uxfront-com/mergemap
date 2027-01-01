import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, globSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, expect, test } from "vitest";

import type { ReviewAnswer } from "../packages/api/src";
import { validate } from "../packages/contracts/src";
import type { ReviewAction } from "../packages/contracts/src";
import {
	clone,
	createRepository,
	temporaryFolder,
	useHome,
	write,
	writeProgram,
} from "../packages/git/src/test-support";
import type { TestRepository } from "../packages/git/src/test-support";
import { behaviorDigest, isActive } from "../packages/review/src";
import { ask, commandFolder, enter, follow, startCommand } from "./command";
import type { RunningCommand } from "./command";

/** Longer than the 10 seconds the command waits for a store that is in use. */
const TIME_LIMIT = 60_000;
/** How long after the command's end the system may take to clear away an engine it killed. */
const GONE_MS = 1000;

let data: string;
let started: Array<RunningCommand>;

beforeEach(() => {
	useHome();
	data = temporaryFolder();
	started = [];
});
afterEach(async () => {
	for (const { child } of started) {
		child.kill("SIGKILL");
	}
});

const environment = (more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
	...process.env,
	MERGEMAP_HOME: data,
	...more,
});

/** Starts the command in a repository, with no browser. */
function start(
	{ folder: cwd }: Pick<TestRepository, "folder">,
	args: Array<string> = [],
	{ folder, env }: { folder?: string; env?: NodeJS.ProcessEnv } = {},
): RunningCommand {
	const command = startCommand({
		cwd,
		args: ["--no-open", ...args],
		env: environment(env),
		folder,
	});
	started.push(command);
	return command;
}

/** Runs the command to an end it reaches by itself. */
const run = (...given: Parameters<typeof start>) => start(...given).ended();

/** Commits the working files, and gives the commit's ID. */
function commitAll(repository: TestRepository, message = "change"): string {
	repository.git("add", "--all");
	repository.git("commit", "--quiet", "--allow-empty", "-m", message);
	return repository.git("rev-parse", "HEAD");
}

/** A clone of a repository, on a branch with one changed file that is pushed. */
function pushedBranch() {
	const source = createRepository();
	write(source.folder, "src/a.ts", "export const a = 1;\n");
	write(source.folder, "src/same.ts", "export const same = 1;\n");
	const base = commitAll(source);
	const checkout = clone(source);
	checkout.git("checkout", "--quiet", "-b", "feature");
	write(checkout.folder, "src/a.ts", "export const a = 2;\n");
	const head = commitAll(checkout);
	checkout.git("push", "--quiet", "origin", "feature");
	return { checkout, base, head };
}

const reviewOf = async ({ call, reviewId }: Awaited<ReturnType<typeof enter>>) => {
	const { status, text } = await call(`/api/v1/reviews/${reviewId}`);
	expect(status, text).toBe(200);
	const review: ReviewAnswer = JSON.parse(text);
	return review;
};

const noticesOf = async ({ call }: Awaited<ReturnType<typeof enter>>): Promise<Array<string>> =>
	JSON.parse((await call("/api/local/launch")).text).notices;

/** Which snapshot a run serves as the latest, and whether the review is at it. */
const latestOf = async ({
	call,
}: Awaited<ReturnType<typeof enter>>): Promise<{ snapshotId: string; isCurrent: boolean }> =>
	JSON.parse((await call("/api/local/sync")).text).latest;

const isRunning = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** Every file of the store that a database left beside itself. */
const leftovers = (): Array<string> => globSync("**/*.sqlite-*", { cwd: data });

/** A copy of the built command, whose engine is a shell script. */
function withEngine(script: string) {
	const folder = join(temporaryFolder(), "dist");
	cpSync(commandFolder, folder, { recursive: true });
	const [engine = ""] = globSync("*/mergemap-engine", { cwd: folder });
	const real = join(folder, "real-engine");
	cpSync(join(folder, engine), real);
	const pidFile = join(folder, "pid");
	writeProgram(folder, engine, `echo $$ > "${pidFile}"\n${script.replace("ENGINE", `"${real}"`)}`);
	return {
		folder,
		real,
		async pid() {
			while (!existsSync(pidFile) || readFileSync(pidFile, "utf8") === "") {
				await sleep(20);
			}
			return Number(readFileSync(pidFile, "utf8"));
		},
	};
}
const hangs = "exec /bin/sleep 600";
const stopsHalfway = "ENGINE | /usr/bin/head -n 2";

test(
	"C1: prints the target, the base and the head, each with its name",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout, base, head } = pushedBranch();
		const command = start(checkout);
		const session = await enter(await command.link());
		const review = await reviewOf(session);

		expect(command.output()).toContain(
			`Target  ${base}  origin/main\nBase    ${base}  the merge base\nHead    ${head}  feature\n`,
		);
		expect(review.title).toBe("feature");
		expect(review.manifest.comparison).toMatchObject({ base, head, method: "merge-base" });
		expect(review.manifest.files.map(({ newPath }) => newPath)).toEqual(["src/a.ts"]);
		expect(session.page).toBe(
			`/reviews/${session.reviewId}/review-changes?file=${review.manifest.files[0]?.fileId}`,
		);
	},
);

test(
	"C1: asks for a target when it can't tell which branch that is",
	{ timeout: TIME_LIMIT },
	async () => {
		const repository = createRepository();
		commitAll(repository);

		const { code, output } = await run(repository);

		expect(code).toBe(1);
		expect(output).toBe(
			"Mergemap can't tell which branch to compare with. Name it, like --target main.\n",
		);
		expect((await run(repository, ["--target", "absent"])).output).toBe(
			'The repository has no commit "absent".\n',
		);
		const wrong = await run(repository, ["--targt", "main"]);
		expect([wrong.code, wrong.output]).toEqual([1, expect.stringContaining("Usage: mergemap")]);
	},
);

test(
	"C1: a review keeps its ID as its branch moves, and a head with no branch goes by its commit",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const open = async (...args: Array<string>) => {
			const command = start(checkout, args);
			const session = await enter(await command.link());
			const { title } = await reviewOf(session);
			await command.ended("SIGINT");
			return { id: session.reviewId, title };
		};
		const first = await open();
		write(checkout.folder, "src/a.ts", "export const a = 3;\n");
		const head = commitAll(checkout);
		expect(await open()).toEqual(first);
		expect(await open("--head", "feature")).toEqual(first);

		const detached = await open("--head", head);
		expect(detached.title).toBe(head.slice(0, 7));
		expect(detached.id).not.toBe(first.id);
	},
);

/** Two branches that each merged the other, so they have two merge bases. */
function crissCross() {
	const repository = createRepository();
	const root = repository.commit({ "a.txt": "a\n" });
	const left = repository.commit({ "a.txt": "left\n" }, root);
	const right = repository.commit({ "a.txt": "a\n", "b.txt": "right\n" }, root);
	const target = repository.commit({ "a.txt": "left\n", "b.txt": "right\n" }, left, right);
	const head = repository.commit({ "a.txt": "head\n", "b.txt": "right\n" }, right, left);
	repository.git("update-ref", "refs/heads/main", target);
	repository.git("update-ref", "refs/heads/feature", head);
	const bases = repository.git("merge-base", "--all", "main", "feature").split("\n");
	expect(bases).toHaveLength(2);
	return { repository, bases, head };
}
const branches = ["--target", "main", "--head", "feature"];

test(
	"C4: several merge bases are listed, and --base opens the review on one",
	{ timeout: TIME_LIMIT },
	async () => {
		const { repository, bases, head } = crissCross();

		const { code, output } = await run(repository, branches);
		expect(code).toBe(1);
		for (const [index, base] of bases.entries()) {
			expect(output).toContain(`  ${index + 1}. ${base}\n`);
		}
		expect(output).toContain(`--base ${bases[0]}`);

		const [, second = ""] = bases;
		const command = start(repository, [...branches, "--base", second]);
		const { manifest } = await reviewOf(await enter(await command.link()));
		expect(manifest.comparison).toMatchObject({ base: second, head, method: "explicit" });
	},
);

test(
	"C4: a number typed in a terminal opens the review on that base",
	{ timeout: TIME_LIMIT },
	async () => {
		const { repository, bases } = crissCross();
		const program = [process.execPath, join(commandFolder, "main.mjs"), "--no-open", ...branches];
		// `script` gives the command a terminal of its own, and takes what is typed from a pipe.
		const args =
			process.platform === "darwin"
				? ["-q", "/dev/null", ...program]
				: ["-qec", program.map((part) => `'${part}'`).join(" "), "/dev/null"];
		const child = spawn("/bin/sh", ["-c", `/bin/cat | exec script "$@"`, "sh", ...args], {
			cwd: repository.folder,
			env: environment(),
			stdio: "pipe",
		});
		const command = follow(child);
		started.push(command);
		await command.printed(/Type its number: /);
		child.stdin.write("7\n");
		await command.printed(/Type a number from 1 to 2: /);
		child.stdin.write("2\n");

		const [link] = await command.printed(/http:\/\/\S+\/launch\/[\w-]+/);
		const { manifest } = await reviewOf(await enter(link));
		expect(manifest.comparison).toMatchObject({ base: bases[1], method: "explicit" });
		// Ctrl+C, as a terminal gets it.
		child.stdin.write("\u0003");
		await command.printed(/First patch: not reached\./);
		child.stdin.end();
	},
);

const notPushed = "This head isn't on any remote-tracking branch, so it isn't pushed.";

test(
	"C5: a head that isn't pushed is named before the link, and no longer after a push",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		write(checkout.folder, "src/a.ts", "export const a = 3;\n");
		commitAll(checkout);
		const command = start(checkout);
		const session = await enter(await command.link());

		const output = command.output();
		expect(output).toContain(`${notPushed}\nOnly committed work is reviewed.\n`);
		expect(output.indexOf(notPushed)).toBeLessThan(output.indexOf("/launch/"));
		expect(await noticesOf(session)).toEqual([notPushed]);

		checkout.git("push", "--quiet", "origin", "feature");
		const after = start(checkout);
		expect(await noticesOf(await enter(await after.link()))).toEqual([]);
		expect(after.output()).not.toContain("isn't pushed");
	},
);

/** A config whose alias leads to a folder. */
const aliasTo = (folder: string): string =>
	JSON.stringify({ compilerOptions: { paths: { "@/*": [`./${folder}/*`] } } });

test(
	"links between unchanged files that the review can't hold are counted, in the terminal and on the page",
	{ timeout: TIME_LIMIT },
	async () => {
		const repository = createRepository();
		write(repository.folder, "tsconfig.json", aliasTo("one"));
		write(repository.folder, "one/b.ts", "export {};\n");
		write(repository.folder, "two/b.ts", "export {};\n");
		for (let index = 0; index < 1010; index += 1) {
			write(repository.folder, `src/${index}.ts`, 'import "@/b";\n');
		}
		const base = commitAll(repository);
		write(repository.folder, "tsconfig.json", aliasTo("two"));
		commitAll(repository);

		const command = start(repository, ["--target", base]);
		const session = await enter(await command.link());
		// Each of the 1,010 files has a link that is gone and one that is new.
		const notice =
			"This change also affects 20 links between unchanged files that aren't in the review.";
		expect(command.output()).toContain(`${notice}\n`);
		expect(await noticesOf(session)).toContain(notice);
		expect((await reviewOf(session)).manifest.edges).toHaveLength(2000);
	},
);

test("C5: uncommitted work is in no answer", { timeout: TIME_LIMIT }, async () => {
	const { checkout } = pushedBranch();
	write(checkout.folder, "src/a.ts", "export const a = 'uncommitted';\n");
	write(checkout.folder, "untracked.ts", "export const b = 'uncommitted';\n");
	const session = await enter(await start(checkout).link());
	const { manifest } = await reviewOf(session);

	expect(manifest.files.map(({ newPath }) => newPath)).toEqual(["src/a.ts"]);
	const files = `/api/v1/snapshots/${manifest.snapshotId}/files/${manifest.files[0]?.fileId}`;
	for (const path of [
		`/api/v1/reviews/${session.reviewId}`,
		`${files}/patch?review=${session.reviewId}`,
		`${files}/anchor?review=${session.reviewId}&side=new&line=1`,
	]) {
		const { status, text } = await session.call(path);
		expect(status, path).toBe(200);
		expect(text).not.toMatch(/uncommitted|untracked/);
	}
});

test("C6: a full run runs nothing of the repository's", { timeout: TIME_LIMIT }, async () => {
	const { checkout } = pushedBranch();
	const markers = temporaryFolder();
	const programs = temporaryFolder();
	/** A script that says it ran, and then does what is asked of it. */
	const trap = (folder: string, path: string, name: string, then = "") =>
		writeProgram(folder, path, `touch "${markers}/${name}"\n${then}`);
	const set = (key: string, value: string) => checkout.git("config", key, value);
	const ran = () => readdirSync(markers).sort();

	write(checkout.folder, ".gitattributes", "*.ts diff=trap\n");
	write(checkout.folder, ".gitignore", "node_modules/\n");
	write(
		checkout.folder,
		"package.json",
		JSON.stringify({
			scripts: Object.fromEntries(
				["preinstall", "postinstall", "prepare", "build", "test"].map((name) => [
					name,
					`touch ${markers}/script-${name}`,
				]),
			),
		}),
	);
	write(
		checkout.folder,
		"src/a.test.mjs",
		`import { writeFileSync } from "node:fs";\nwriteFileSync("${markers}/test-file", "");\n`,
	);
	commitAll(checkout);
	checkout.git("push", "--quiet", "origin", "feature");
	for (const hook of ["post-index-change", "pre-commit", "post-checkout"]) {
		trap(checkout.folder, `.git/hooks/${hook}`, "hook");
	}
	const planted = join(checkout.folder, "node_modules/.bin");
	trap(planted, "git", "planted-git");
	trap(planted, "xdg-open", "planted-xdg-open");
	set("core.fsmonitor", trap(programs, "fsmonitor", "fsmonitor"));
	set("diff.trap.textconv", trap(programs, "textconv", "textconv", 'cat "$1"'));

	// Each trap works: run by hand, it leaves its marker.
	write(checkout.folder, "src/a.ts", "export const a = 4;\n");
	checkout.git("diff");
	checkout.git("commit", "--quiet", "-am", "by hand");
	checkout.git("push", "--quiet", "origin", "feature");
	execFileSync(join(planted, "git"));
	execFileSync(join(planted, "xdg-open"));
	execFileSync(process.execPath, [join(checkout.folder, "src/a.test.mjs")]);
	const { scripts } = JSON.parse(readFileSync(join(checkout.folder, "package.json"), "utf8"));
	for (const script of Object.values<string>(scripts)) {
		execFileSync("/bin/sh", ["-c", script]);
	}
	expect(ran()).toEqual([
		"fsmonitor",
		"hook",
		"planted-git",
		"planted-xdg-open",
		"script-build",
		"script-postinstall",
		"script-preinstall",
		"script-prepare",
		"script-test",
		"test-file",
		"textconv",
	]);
	for (const marker of ran()) {
		execFileSync("/bin/rm", [join(markers, marker)]);
	}

	// Linux finds the browser's program on PATH, and macOS has one place for it.
	const opened = join(programs, "opened");
	writeProgram(programs, "bin/xdg-open", `printf '%s' "$1" > "${opened}"`);
	const path = [planted, join(programs, "bin"), process.env.PATH].join(":");
	const command = startCommand({
		cwd: checkout.folder,
		args: process.platform === "darwin" ? ["--no-open"] : [],
		env: environment({ PATH: path }),
	});
	started.push(command);
	const link = await command.link();
	const session = await enter(link);
	const { manifest } = await reviewOf(session);
	for (const { fileId } of manifest.files) {
		const patch = `/api/v1/snapshots/${manifest.snapshotId}/files/${fileId}/patch?review=${session.reviewId}`;
		expect((await session.call(patch)).status).toBe(200);
	}
	if (process.platform !== "darwin") {
		while (!existsSync(opened)) {
			await sleep(20);
		}
		expect(readFileSync(opened, "utf8")).toBe(link);
	}
	await command.ended("SIGINT");
	expect(ran()).toEqual([]);
});

test(
	"a repeated edit is a group, which is marked and undone across runs, on an earlier review too",
	{ timeout: TIME_LIMIT },
	async () => {
		const names = ["a", "b", "c", "d"];
		const repository = createRepository();
		for (const name of names) {
			write(repository.folder, `src/${name}.ts`, `use(oldClock);\nend("${name}");\n`);
		}
		const base = commitAll(repository);
		for (const name of names) {
			const more = name === "d" ? "more();\n" : "";
			write(repository.folder, `src/${name}.ts`, `use(newClock);\n${more}end("${name}");\n`);
		}
		commitAll(repository);
		const args = ["--target", base];
		const first = start(repository, args);
		const session = await enter(await first.link());
		const { patterns, manifest } = await reviewOf(session);
		expect(patterns).toMatchObject([
			{
				ruleId: "replace-text",
				transformation: { kind: "replace-text", from: "use(oldClock);", to: "use(newClock);" },
				matches: [{}, {}, {}],
				exceptions: [{}],
			},
		]);
		const act = async (
			{ call, reviewId }: typeof session,
			operationId: string,
			action: ReviewAction,
		) => {
			const body = { operationId, snapshotId: manifest.snapshotId, action };
			const { status, text } = await call(`/api/v1/reviews/${reviewId}/events`, "POST", body);
			return { status, marked: JSON.parse(text).marks?.length };
		};
		const [{ id: patternId, manifestDigest } = { id: "", manifestDigest: "" }] = patterns;
		const mark: ReviewAction = { kind: "mark-group", patternId, manifestDigest };
		expect(await act(session, "op_1", mark)).toEqual({ status: 201, marked: 3 });
		await first.ended("SIGINT");

		// The analysis of the next commit fails, so the earlier review opens with its group.
		write(repository.folder, "src/a.ts", "another();\n");
		commitAll(repository);
		const later = start(repository, args, { folder: withEngine(stopsHalfway).folder });
		const again = await enter(await later.link());
		const reopened = await reviewOf(again);
		expect(reopened.patterns).toEqual(patterns);
		expect(reopened.marks).toHaveLength(3);
		const undo: ReviewAction = { kind: "undo-group", batchId: "op_1" };
		expect(await act(again, "op_2", undo)).toEqual({ status: 201, marked: 3 });
		const { marks } = await reviewOf(again);
		expect(marks.map(({ history }) => history.at(-1)?.kind)).toEqual(Array(3).fill("unmarked"));
	},
);

/** Makes the command's search for repeated edits never end, and gives the file that says it began. */
function neverEndSearch(folder: string): string {
	const begun = join(folder, "begun");
	writeFileSync(
		join(folder, "patterns-worker.mjs"),
		`import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(begun)}, "");\nfor (;;) {}\n`,
	);
	return begun;
}

/** Files with one edit, four of them unless they're named, on a branch. */
function repeatedEdit(names = ["a", "b", "c", "d"]) {
	const repository = createRepository();
	const saveAll = (clock: string) => {
		for (const name of names) {
			write(repository.folder, `src/${name}.ts`, `use(${clock});\n`);
		}
		return commitAll(repository);
	};
	const base = saveAll("oldClock");
	saveAll("newClock");
	return { repository, args: ["--target", base] };
}

function copyOfCommand(): string {
	const folder = join(temporaryFolder(), "dist");
	cpSync(commandFolder, folder, { recursive: true });
	return folder;
}

test(
	"a search for repeated edits that doesn't end is given up, and the review opens",
	{ timeout: TIME_LIMIT },
	async () => {
		const { repository, args } = repeatedEdit();
		const folder = copyOfCommand();
		neverEndSearch(folder);
		const command = start(repository, args, { folder });
		const session = await enter(await command.link());
		const notice = "Looking for repeated edits took too long, so none are listed.";
		expect(command.output()).toContain(notice);
		// The time that the command tells has the search in it.
		const [, seconds] = /^Analysis: (\d+\.\d) s$/m.exec(command.output()) ?? [];
		expect(Number(seconds)).toBeGreaterThanOrEqual(5);
		expect(await noticesOf(session)).toContain(notice);
		const { patterns, manifest } = await reviewOf(session);
		expect(patterns).toEqual([]);
		expect(manifest.patternSearch).toBe("out-of-time");
		expect(manifest.files).toHaveLength(4);
	},
);

test(
	"group: C17 a search for repeated edits that ends with no answer leaves the review open, and says so",
	{ timeout: TIME_LIMIT },
	async () => {
		const { repository, args } = repeatedEdit();
		const folder = copyOfCommand();
		writeFileSync(join(folder, "patterns-worker.mjs"), "");
		const command = start(repository, args, { folder });
		const session = await enter(await command.link());
		const notice = "Repeated edits couldn't be looked for.";
		expect(command.output()).toContain("Something went wrong in Mergemap.");
		expect(command.output()).toContain(notice);
		expect(await noticesOf(session)).toContain(notice);
		const { patterns, manifest } = await reviewOf(session);
		expect(patterns).toEqual([]);
		expect(manifest.patternSearch).toBe("failed");
		expect(manifest.files).toHaveLength(4);
	},
);

test(
	"follow: C24 an older run has the later comparison only once its groups are there, and never one that was stopped",
	{ timeout: TIME_LIMIT },
	async () => {
		const { repository, args } = repeatedEdit();
		const older = await enter(await start(repository, args).link());
		const own = await reviewOf(older);
		for (const name of ["a", "b", "c", "d"]) {
			write(repository.folder, `src/${name}.ts`, "use(lastClock);\n");
		}
		const head = commitAll(repository);

		const folder = copyOfCommand();
		const begun = neverEndSearch(folder);
		const stopped = start(repository, args, { folder });
		while (!existsSync(begun)) {
			await sleep(20);
		}
		// The review isn't at one that the older run can't read either.
		const stays = { snapshotId: own.manifest.snapshotId, isCurrent: true };
		expect(await latestOf(older)).toEqual(stays);
		expect((await stopped.ended("SIGINT")).code).toBe(130);
		expect(await latestOf(older)).toEqual(stays);

		const later = await enter(await start(repository, args).link());
		const now = await reviewOf(older);
		expect(now.manifest.comparison.head).toBe(head);
		expect(now.patterns).toHaveLength(1);
		expect(now).toEqual(await reviewOf(later));
	},
);

/** Does one thing on the comparison a run has as the latest. */
async function act(session: Awaited<ReturnType<typeof enter>>, action: ReviewAction) {
	const { manifest } = await reviewOf(session);
	const body = { operationId: `op_${Math.random()}`, snapshotId: manifest.snapshotId, action };
	return session.call(`/api/v1/reviews/${session.reviewId}/events`, "POST", body);
}

const fileIn = ({ manifest }: ReviewAnswer, path: string) => {
	const file = manifest.files.find(({ newPath }) => newPath === path);
	return { fileId: file?.fileId ?? "", contextDigest: file?.patchDigest ?? "" };
};
const groupOf = ({ patterns: [group] }: ReviewAnswer) => ({
	kind: "mark-group" as const,
	patternId: group?.id ?? "",
	manifestDigest: group?.manifestDigest ?? "",
});

test(
	"group: C7 once a file of a group changes, the old group marks nothing, and the new one lacks it",
	{ timeout: TIME_LIMIT },
	async () => {
		const { repository, args } = repeatedEdit();
		const first = start(repository, args);
		const before = await enter(await first.link());
		const shown = await reviewOf(before);
		expect(shown.manifest.patternSearch).toBe("complete");
		expect(shown.patterns).toMatchObject([
			{ matches: [1, 1, 1, 1].map((occurrences) => ({ occurrences })) },
		]);
		await act(before, { kind: "mark-file", ...fileIn(shown, "src/a.ts") });
		await first.ended("SIGINT");

		write(repository.folder, "src/b.ts", "use(newClock);\nmore();\n");
		commitAll(repository);
		const later = await enter(await start(repository, args).link());
		const now = await reviewOf(later);
		const changed = fileIn(now, "src/b.ts").fileId;
		expect(now.patterns).toHaveLength(1);
		expect(now.patterns[0]?.matches).toHaveLength(3);
		expect(now.patterns[0]?.exceptions).toMatchObject([{ fileId: changed }]);
		expect(now.patterns[0]?.matches.map(({ fileId }) => fileId)).not.toContain(changed);

		await act(later, { kind: "mark-file", ...fileIn(now, "src/c.ts") });
		const { marks } = await reviewOf(later);
		expect(marks).toHaveLength(1);
		const { status, text } = await act(later, groupOf(shown));
		expect([status, JSON.parse(text).code]).toEqual([400, "invalid_request"]);
		const stale = { ...groupOf(now), manifestDigest: groupOf(shown).manifestDigest };
		expect((await act(later, stale)).status).toBe(409);
		expect((await reviewOf(later)).marks).toEqual(marks);
		const earlier = await later.call(
			`/api/v1/reviews/${later.reviewId}?comparison=${shown.manifest.comparison.id}`,
		);
		expect(JSON.parse(earlier.text).marks).toHaveLength(1);

		expect((await act(later, groupOf(now))).status).toBe(201);
		expect((await reviewOf(later)).marks).toHaveLength(3);
	},
);

/** The paths of the files that are marked on the comparison a run opened. */
async function markedIn(session: Awaited<ReturnType<typeof enter>>): Promise<Array<string>> {
	const { marks, manifest } = await reviewOf(session);
	const marked = new Set(marks.filter(isActive).map(({ fileId }) => fileId));
	return manifest.files.flatMap(({ fileId, newPath }) =>
		marked.has(fileId) ? [newPath ?? ""] : [],
	);
}

test(
	"carry: C1 a push that changes one marked file leaves the others marked, and that one open",
	{ timeout: TIME_LIMIT },
	async () => {
		const repository = createRepository();
		const names = ["a", "b", "c"];
		for (const name of names) {
			write(repository.folder, `src/${name}.ts`, `export const ${name} = 1;\n`);
		}
		const args = ["--target", commitAll(repository)];
		for (const name of names) {
			write(repository.folder, `src/${name}.ts`, `export const ${name}${name} = "${name}";\n`);
		}
		commitAll(repository);
		const first = start(repository, args);
		const before = await enter(await first.link());
		const shown = await reviewOf(before);
		const contextDigest = await behaviorDigest([]);
		for (const { fileId } of shown.manifest.files) {
			expect((await act(before, { kind: "mark-file", fileId, contextDigest })).status).toBe(201);
		}
		await first.ended("SIGINT");

		write(repository.folder, "src/b.ts", "export const b = 2;\n");
		commitAll(repository);
		const later = await enter(await start(repository, args).link());

		expect(await markedIn(later)).toEqual(["src/a.ts", "src/c.ts"]);
		const earlier = await later.call(
			`/api/v1/reviews/${later.reviewId}?comparison=${shown.manifest.comparison.id}`,
		);
		expect(JSON.parse(earlier.text).marks).toHaveLength(3);
	},
);

test.each([4, 3])(
	"carry: C3 a file that leaves a marked group of %i is open, and the others stay marked",
	{ timeout: TIME_LIMIT },
	async (size) => {
		const { repository, args } = repeatedEdit(["a", "b", "c", "d"].slice(0, size));
		const first = start(repository, args);
		const before = await enter(await first.link());
		expect((await act(before, groupOf(await reviewOf(before)))).status).toBe(201);
		expect(await markedIn(before)).toHaveLength(size);
		await first.ended("SIGINT");

		// The second push is to a file in no group, so what was carried carries again.
		const rest = ["src/a.ts", "src/c.ts", "src/d.ts"].slice(0, size - 1);
		for (const [path, text] of [
			["src/b.ts", "use(newClock);\nmore();\n"],
			["other.ts", "other();\n"],
		] as const) {
			write(repository.folder, path, text);
			commitAll(repository);
			const command = start(repository, args);
			const session = await enter(await command.link());
			expect((await reviewOf(session)).patterns).toHaveLength(size === 4 ? 1 : 0);
			expect(await markedIn(session)).toEqual(rest);
			await command.ended("SIGINT");
		}
	},
);

test.each(["a new review", "an earlier review"])(
	"Ctrl+C ends a search for repeated edits at once, on %s",
	{ timeout: TIME_LIMIT },
	async (which) => {
		const { repository, args } = repeatedEdit();
		let folder = copyOfCommand();
		if (which === "an earlier review") {
			const first = start(repository, args);
			await first.link();
			await first.ended("SIGINT");
			// Saved by a version that kept no groups, so they have to be looked for.
			const [index = ""] = globSync("**/index.sqlite", { cwd: data });
			const database = new DatabaseSync(join(data, index));
			database.exec("UPDATE snapshots SET groups = NULL");
			database.close();
			write(repository.folder, "src/a.ts", "use(newClock);\n\n");
			commitAll(repository);
			folder = withEngine(stopsHalfway).folder;
		}
		const begun = neverEndSearch(folder);
		const command = start(repository, args, { folder });
		while (!existsSync(begun)) {
			await sleep(20);
		}
		const asked = performance.now();
		const { code, output } = await command.ended("SIGINT");
		expect(performance.now() - asked).toBeLessThan(2000);
		expect(code).toBe(130);
		expect(output.trimEnd()).toMatch(/The analysis was stopped\.$/);
	},
);

test.each([
	["killed", hangs, /The engine ended on SIGKILL\./],
	["cut off halfway", stopsHalfway, /engine/i],
])(
	"C7: an engine that is %s leaves the earlier review to open, with the reason",
	{ timeout: TIME_LIMIT },
	async (how, script, reason) => {
		const { checkout, base, head } = pushedBranch();
		const first = start(checkout);
		const session = await enter(await first.link());
		const saved = await reviewOf(session);
		await first.ended("SIGINT");
		write(checkout.folder, "src/a.ts", "export const a = 3;\n");
		commitAll(checkout);

		const engine = withEngine(script);
		const command = start(checkout, [], { folder: engine.folder });
		if (how === "killed") {
			process.kill(await engine.pid(), "SIGKILL");
		}
		const later = await enter(await command.link());

		const earlier = `This is the earlier review, from ${base.slice(0, 7)} to ${head.slice(0, 7)}.`;
		expect(command.output()).toMatch(reason);
		expect(command.output()).toMatch(/The analysis failed after (less than )?\d+\.\d s\./);
		expect(command.output()).toContain(earlier);
		const notices = await noticesOf(later);
		expect(notices).toEqual([expect.stringMatching(reason), earlier]);
		const { manifest } = await reviewOf(later);
		expect(manifest).toEqual(saved.manifest);
		const patch = `/api/v1/snapshots/${manifest.snapshotId}/files/${manifest.files[0]?.fileId}/patch?review=${later.reviewId}`;
		expect((await later.call(patch)).text).toContain("export const a = 2;");
	},
);

test(
	"C7: with no earlier review, a failed analysis says why and exits with 1",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const { code, output } = await run(checkout, [], { folder: withEngine("exit 3").folder });

		expect(code).toBe(1);
		expect(output).toMatch(
			/The engine ended with exit code 3\.\nThe analysis failed after (less than )?\d/,
		);
		expect(output).not.toContain("/launch/");
		expect(leftovers()).toEqual([]);
	},
);

/** What a process listens on, as the system says. */
const listening = (pid: number | undefined): Array<string> =>
	execFileSync("lsof", ["-nP", "-a", "-iTCP", "-sTCP:LISTEN", "-p", String(pid)], {
		encoding: "utf8",
	})
		.trim()
		.split("\n")
		.slice(1);

test(
	"C8: listens on this machine only, on a port of its own, and its link works once",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const [first, second] = [start(checkout), start(checkout)];
		const [link, other] = [await first.link(), await second.link()];
		const { origin, pathname, port } = new URL(link);

		expect(listening(first.child.pid)).toEqual([expect.stringContaining(` 127.0.0.1:${port} `)]);
		expect(new URL(other).port).not.toBe(port);

		// Neither a wrong token nor a prefetch uses the link up.
		expect((await ask(origin, `${pathname}x`)).status).toBe(403);
		const prefetch = await ask(origin, pathname, { headers: { "sec-purpose": "prefetch" } });
		expect([prefetch.status, prefetch.headers["set-cookie"]]).toEqual([403, undefined]);

		const used = await ask(origin, pathname);
		expect(used.status).toBe(303);
		expect(used.headers["set-cookie"]).toEqual([
			expect.stringMatching(
				new RegExp(`^mergemap_${port}=[\\w-]{43}; Path=/api; HttpOnly; SameSite=Strict$`),
			),
		]);
		const again = await ask(origin, pathname);
		expect([again.status, again.headers["set-cookie"]]).toEqual([403, undefined]);
		expect(again.text).toContain("Run <code>mergemap</code> again");
		// Another run's session is no session here.
		const elsewhere = await enter(other);
		const cookie = elsewhere.cookie.replace(/^mergemap_\d+/, `mergemap_${port}`);
		const { status } = await ask(origin, "/api/local/launch", { headers: { cookie } });
		expect(status).toBe(401);
	},
);

/** Checks that an answer is the contract's error, and gives nothing away. */
function expectError({ status, text, headers }: Awaited<ReturnType<typeof ask>>, code: string) {
	expect(validate("api-error", JSON.parse(text)).ok, text).toBe(true);
	expect(JSON.parse(text).code).toBe(code);
	expect(text).not.toMatch(/\/Users|\/home|\/private|\/tmp|\bat \w|\.m?[jt]s\b/);
	expect(headers["content-type"]).toContain("application/json");
	expect(headers["cache-control"]).toBe("no-store");
	return status;
}

test(
	"C9: C13: no session, a foreign Origin and a foreign Host are each refused",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const { origin, cookie, reviewId, call } = await enter(await start(checkout).link());
		const json = { "content-type": "application/json" };
		const requests: Array<{ path: string; method?: string }> = [
			{ path: `/api/v1/reviews/${reviewId}` },
			{ path: `/api/v1/reviews/${reviewId}/events`, method: "POST" },
			{ path: "/api/local/launch" },
			{ path: "/api/local/milestones", method: "POST" },
			{ path: `/api/local/reviews/${reviewId}/drafts`, method: "PUT" },
			{ path: "/api/nothing" },
		];
		for (const { path, method = "GET" } of requests) {
			const body = method === "GET" ? undefined : '{"name":"map"}';
			const as = (headers: Record<string, string>) =>
				ask(origin, path, { method, headers: { ...json, ...headers }, body });
			expect(expectError(await as({ origin }), "unauthenticated"), path).toBe(401);
			expect(expectError(await as({ origin, cookie: `${cookie}x` }), "unauthenticated")).toBe(401);
			for (const foreign of [
				"http://evil.test",
				"null",
				origin.replace("127.0.0.1", "localhost"),
			]) {
				expect(expectError(await as({ cookie, origin: foreign }), "refused"), path).toBe(403);
			}
			for (const host of ["evil.test", "localhost", "127.0.0.1", "a b", "evil.test/@127.0.0.1"]) {
				expect(expectError(await as({ cookie, origin, host }), "refused"), host).toBe(403);
			}
			if (method !== "GET") {
				// A form of another site can leave the header out in some browsers.
				expect(expectError(await as({ cookie }), "refused"), path).toBe(403);
			}
		}
		for (const path of ["/", "/reviews/x", "/launch/x"]) {
			expect(
				expectError(await ask(origin, path, { headers: { host: "evil.test" } }), "refused"),
			).toBe(403);
		}
		// Nothing of it was applied, and the page's own requests still are.
		expect((await call(`/api/v1/reviews/${reviewId}/events?after=0`)).text).toBe(
			'{"events":[],"cursor":0}',
		);
		expect((await call("/api/local/milestones", "POST", { name: "map" })).status).toBe(204);
	},
);

test(
	"C10: another review, a path and an unknown ID get the same bytes",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		checkout.git("checkout", "--quiet", "-b", "other");
		write(checkout.folder, "src/other.ts", "export const other = 1;\n");
		commitAll(checkout);
		const other = start(checkout);
		const elsewhere = await enter(await other.link());
		const { manifest: hidden } = await reviewOf(elsewhere);
		const session = await enter(await start(checkout, ["--head", "feature"]).link());
		expect(session.reviewId).not.toBe(elsewhere.reviewId);
		const { manifest } = await reviewOf(session);
		const [file] = manifest.files;
		const files = `/api/v1/snapshots/${manifest.snapshotId}/files`;
		const through = `?review=${session.reviewId}`;
		const unknown = await session.call("/api/v1/reviews/rev_x");
		expect(expectError(unknown, "not_found")).toBe(404);

		for (const path of [
			`/api/v1/reviews/${elsewhere.reviewId}`,
			`/api/v1/reviews/${elsewhere.reviewId}/events?after=0`,
			...[session, elsewhere].flatMap(({ reviewId }) =>
				["patch", "anchor"].map(
					(part) =>
						`/api/v1/snapshots/${hidden.snapshotId}/files/${hidden.files[0]?.fileId}/${part}?review=${reviewId}`,
				),
			),
			`${files}/${file?.fileId}/patch?review=${elsewhere.reviewId}`,
			`/api/local/reviews/${elsewhere.reviewId}/drafts`,
			"/api/v1/reviews/x/../../../nothing",
			"/api/v1/reviews/..%2F..%2Fetc%2Fpasswd",
			"/api/v1/reviews/%2e%2e/%2e%2e/etc/passwd",
			`${files}/../../../package.json/patch${through}`,
			`${files}/..%2f..%2fpackage.json/patch${through}`,
			`${files}/%2e%2e%2fpackage.json/patch${through}`,
			`${files}/..%5cpackage.json/patch${through}`,
			`${files}/src%2Fa.ts/patch${through}`,
			`${files}/${file?.newBlob}/patch${through}`,
			"/api/v1",
			"/api",
			"/api/v2/reviews",
			"/api/local/..%2f..",
		]) {
			const answer = await session.call(path);
			expect([answer.status, answer.text], path).toEqual([404, unknown.text]);
		}
		// A path outside the API is one of the app's, and never one of the disk's.
		for (const path of [
			"/api/v1/reviews/../../../../etc/passwd",
			"/../../main.mjs",
			"/..%2f..%2fmain.mjs",
			"/_nuxt/%2e%2e/%2e%2e/main.mjs",
		]) {
			const { text } = await session.call(path);
			expect(text === unknown.text || text.includes('id="__nuxt"'), path).toBe(true);
		}
	},
);

test("C13: a draft or a milestone that isn't one is refused", { timeout: TIME_LIMIT }, async () => {
	const { checkout } = pushedBranch();
	const session = await enter(await start(checkout).link());
	const { manifest } = await reviewOf(session);
	const drafts = `/api/local/reviews/${session.reviewId}/drafts`;
	const anchorPath = `/api/v1/snapshots/${manifest.snapshotId}/files/${manifest.files[0]?.fileId}/anchor?review=${session.reviewId}&side=new&line=1`;
	const anchor = JSON.parse((await session.call(anchorPath)).text);
	const refused = [
		undefined,
		null,
		[],
		{},
		{ anchor },
		{ anchor, body: 1 },
		{ anchor: { ...anchor, comparisonId: "cmp_x" }, body: "a" },
		{ anchor: { ...anchor, fileId: "file_x" }, body: "a" },
	];
	for (const body of refused) {
		const answer = await session.call(drafts, "PUT", body);
		expect(expectError(answer, "invalid_request"), JSON.stringify(body)).toBe(400);
	}
	for (const body of [undefined, {}, { name: "toString" }, { name: 1 }]) {
		const answer = await session.call("/api/local/milestones", "POST", body);
		expect(expectError(answer, "invalid_request")).toBe(400);
	}
	const large = await session.call(drafts, "PUT", { anchor, body: "x".repeat(300 * 1024) });
	expect(expectError(large, "invalid_request")).toBe(413);
	// The rest of the body is never read, so the connection isn't one to send another request on.
	expect(large.headers.connection).toBe("close");
	expect((await session.call(drafts)).text).toBe("[]");

	expect((await session.call(drafts, "PUT", { anchor, body: "Why?" })).status).toBe(204);
	expect(JSON.parse((await session.call(drafts)).text)).toEqual([
		{ anchor, body: "Why?", path: "src/a.ts" },
	]);
	const elsewhere = await session.call("/api/local/reviews/rev_x/drafts", "PUT", {
		anchor,
		body: "a",
	});
	expect(expectError(elsewhere, "not_found")).toBe(404);
	// The one media type that another site can't send without asking first.
	const { origin, cookie } = session;
	const plain = await ask(origin, drafts, {
		method: "PUT",
		headers: { origin, cookie, "content-type": "text/plain" },
		body: JSON.stringify({ anchor, body: "a" }),
	});
	expect(expectError(plain, "invalid_request")).toBe(400);
	expect(JSON.parse((await session.call(drafts)).text)).toHaveLength(1);
	expect((await session.call(drafts, "PUT", { anchor, body: "" })).status).toBe(204);
	expect((await session.call(drafts)).text).toBe("[]");
});

test(
	"C15: every answer has the policy, and only the app's own files may be kept",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const { origin, page, call } = await enter(await start(checkout).link());
		const { text: html } = await ask(origin, page);
		const [script = ""] = /\/_nuxt\/[\w-]+\.js/.exec(html) ?? [];
		for (const path of [page, "/any/other/page", script, "/api/local/launch", "/launch/x", "/"]) {
			const { headers } = await call(path);
			expect(headers["content-security-policy"], path).toMatch(
				/^default-src 'none'; script-src 'self'( 'sha256-[\w+/=]+')+; style-src 'self';/,
			);
			expect(headers["content-security-policy"]).not.toContain("unsafe");
			expect(headers["x-content-type-options"]).toBe("nosniff");
			expect(headers["referrer-policy"]).toBe("no-referrer");
			expect(headers["cache-control"], path).toBe(path === script ? undefined : "no-store");
		}
		expect((await ask(origin, script)).headers["content-type"]).toContain("javascript");
		const home = await ask(origin, "/");
		expect([home.status, home.headers.location]).toEqual([302, page]);
		for (const name of ["index.html", "200.html", "404.html"]) {
			const built = readFileSync(join(commandFolder, "web", name), "utf8");
			expect(built.split('<meta name="mergemap-provider" content="local">')).toHaveLength(2);
		}
	},
);

test(
	"C16: the command ends once nothing reads what it prints",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const command = start(checkout);
		const { call } = await enter(await command.link());
		command.child.stdout?.destroy();
		command.child.stderr?.destroy();
		// The page reports the map, which is the next thing to print.
		await call("/api/local/milestones", "POST", { name: "map" });

		const { code } = await command.ended();

		expect(code).toBe(130);
		expect(leftovers()).toEqual([]);
	},
);

test.each(["SIGINT", "SIGTERM"] as const)(
	"C16: %s during the analysis leaves nothing behind",
	{ timeout: TIME_LIMIT },
	async (signal) => {
		const { checkout } = pushedBranch();
		const engine = withEngine(hangs);
		const command = start(checkout, [], { folder: engine.folder });
		const pid = await engine.pid();
		expect(isRunning(pid)).toBe(true);
		expect(leftovers()).not.toEqual([]);

		const { code, output } = await command.ended(signal);

		expect(code).toBe(130);
		expect(output).toContain("The analysis was stopped.");
		expect(output).not.toMatch(/failed|\/launch\//);
		// The command kills the engine and ends without waiting for the system to clear it away.
		await expect.poll(() => isRunning(pid), { timeout: GONE_MS }).toBe(false);
		expect(leftovers()).toEqual([]);
	},
);

test.each(["SIGINT", "SIGTERM"] as const)(
	"C16: %s during the review leaves nothing behind",
	{ timeout: TIME_LIMIT },
	async (signal) => {
		const { checkout } = pushedBranch();
		const command = start(checkout);
		const { origin, cookie, call } = await enter(await command.link());
		expect((await call("/api/local/launch")).status).toBe(200);
		expect(leftovers()).not.toEqual([]);
		// A request whose body never ends doesn't hold the command up.
		const waiting = request(`${origin}/api/local/milestones`, {
			method: "POST",
			headers: {
				cookie,
				origin,
				"content-type": "application/json",
				"content-length": 100,
				expect: "100-continue",
			},
		});
		const cutOff = once(waiting, "error");
		waiting.flushHeaders();
		await once(waiting, "continue");
		waiting.write("{");

		const { code } = await command.ended(signal);

		expect(code).toBe(130);
		await cutOff;
		await expect(ask(origin, "/")).rejects.toMatchObject({ code: "ECONNREFUSED" });
		expect(leftovers()).toEqual([]);
	},
);

test(
	"C17: a page that is never opened leaves two times unreached, and names them",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const command = start(checkout);
		await command.link();
		const { output } = await command.ended("SIGINT");

		expect(output).toMatch(/Analysis: (less than )?\d+\.\d s\nOpen the review: /);
		expect(output).toMatch(/\nUsable map: not reached\.\nFirst patch: not reached\.\n$/);
	},
);

test(
	"C17: a comparison that changes no file has no review to open",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout, head } = pushedBranch();
		const { code, output } = await run(checkout, ["--target", "feature"]);

		const short = head.slice(0, 7);
		expect(code).toBe(0);
		expect(output).toContain(
			`Nothing changed from ${short} to ${short}, so there is no review to open.\n`,
		);
		expect(output).not.toMatch(/Analysis|not reached|launch/);
		expect(readdirSync(data)).toEqual([]);
	},
);

test(
	"C13: an error nobody expected is told in the terminal, and not to the page",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const command = start(checkout);
		const session = await enter(await command.link());
		const { manifest } = await reviewOf(session);
		const drafts = `/api/local/reviews/${session.reviewId}/drafts`;
		const file = `/api/v1/snapshots/${manifest.snapshotId}/files/${manifest.files[0]?.fileId}`;
		const anchor = JSON.parse(
			(await session.call(`${file}/anchor?review=${session.reviewId}&side=new&line=1`)).text,
		);
		expect((await session.call(drafts, "PUT", { anchor, body: "a" })).status).toBe(204);
		const [log = ""] = globSync("*/log.sqlite", { cwd: data });
		const other = new DatabaseSync(join(data, log));
		other.exec("UPDATE drafts SET record = '{'");
		other.close();

		expect(expectError(await session.call(drafts), "internal_error")).toBe(500);
		await command.printed(/The draft at .* in .*log\.sqlite/);
	},
);

test(
	"C19: the first page is of a file that has a patch, when there is one",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		write(checkout.folder, "a.bin", Buffer.from([0, 1]));
		commitAll(checkout);
		const session = await enter(await start(checkout).link());
		const { manifest } = await reviewOf(session);

		expect(manifest.files.map(({ patch }) => patch)).toEqual(["binary", "complete"]);
		expect(session.page).toContain(`?file=${manifest.files[1]?.fileId}`);
	},
);

/** Makes the store, and gives the path of its log. */
async function storedLog(repository: TestRepository): Promise<string> {
	expect((await run(repository, ["--clear-cache"])).code).toBe(0);
	const [log = ""] = globSync("*/log.sqlite", { cwd: data });
	return join(data, log);
}

interface Failure {
	name: string;
	/** The words of the package that says so. */
	words: RegExp;
	/** Breaks it, and gives what to run. */
	prepare(): Promise<Parameters<typeof start>>;
}
const failures: Array<Failure> = [
	{
		name: "shallow-history",
		words: /This is a shallow clone, .*git fetch --unshallow/,
		async prepare() {
			const { checkout } = pushedBranch();
			checkout.git("push", "--quiet", "origin", "feature");
			write(checkout.folder, "src/b.ts", "");
			commitAll(checkout);
			checkout.git("push", "--quiet", "origin", "feature");
			const shallow = clone(checkout, "--depth=1", "--no-single-branch");
			return [shallow, ["--target", "origin/main"]];
		},
	},
	{
		name: "git-too-old",
		words: /Mergemap needs Git 2\.34 or later, and this one is "git version 2\.20\.0"/,
		async prepare() {
			const programs = temporaryFolder();
			// The installed Git answers the rest, so only the version is wrong.
			writeProgram(
				programs,
				"git",
				`case "$*" in *" version") echo "git version 2.20.0" ;; *) PATH='${process.env.PATH}' exec git "$@" ;; esac`,
			);
			const env = { PATH: `${programs}:${process.env.PATH}` };
			return [pushedBranch().checkout, [], { env }];
		},
	},
	{
		name: "unsupported-path",
		words: /The changed path "\\xff\.txt" isn't valid UTF-8/,
		async prepare() {
			const repository = createRepository();
			const base = repository.commit({ "a.txt": "a\n" });
			const entry = Buffer.from(`100644 ${repository.blob("b\n")}\tX.txt\0`);
			entry[entry.indexOf("X.txt")] = 0xff;
			const head = repository.commitIndex(entry, base);
			return [repository, ["--target", base, "--head", head]];
		},
	},
	{
		name: "newer-store",
		words: /log\.sqlite has store version 99, .*Update Mergemap to open it\./,
		async prepare() {
			const { checkout } = pushedBranch();
			const log = new DatabaseSync(await storedLog(checkout));
			log.exec("PRAGMA user_version = 99");
			log.close();
			return [checkout];
		},
	},
	{
		name: "unreadable-log",
		words: /log\.sqlite or its -wal is damaged, .*Move the folder/,
		async prepare() {
			const { checkout } = pushedBranch();
			writeFileSync(await storedLog(checkout), "this is no database".repeat(1000));
			return [checkout];
		},
	},
	{
		name: "busy",
		words:
			/Another Mergemap is using the store\..*\n.*log\.sqlite was in use for more than 10 seconds/,
		async prepare() {
			const { checkout } = pushedBranch();
			const log = new DatabaseSync(await storedLog(checkout));
			log.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;");
			closeLater.push(log);
			return [checkout];
		},
	},
];
const closeLater: Array<DatabaseSync> = [];
afterEach(() => {
	for (const database of closeLater.splice(0)) {
		database.close();
	}
});

test.each(failures)(
	"C18: $name reaches the person in its own words",
	{ timeout: TIME_LIMIT },
	async ({ words, prepare }) => {
		const { code, output } = await run(...(await prepare()));

		expect(output).toMatch(words);
		expect(output).not.toMatch(/^ {4}at /m);
		expect(output).not.toContain("Something went wrong");
		expect(code).toBe(1);
	},
);

test(
	"C18: any other error is one sentence, and its stack shows only when asked for",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const file = join(data, "file");
		writeFileSync(file, "");
		const env = { MERGEMAP_HOME: join(file, "inside") };

		const { code, output } = await run(checkout, [], { env });
		expect(code).toBe(1);
		expect(output).toMatch(/\nSomething went wrong in Mergemap\. .*MERGEMAP_DEBUG=1.*\n$/);
		const debugged = await run(checkout, [], { env: { ...env, MERGEMAP_DEBUG: "1" } });
		expect(debugged.output).toMatch(/^ {4}at /m);
		expect(debugged.output).toContain("ENOTDIR");
	},
);

test(
	"C14: --clear-cache removes the saved analyses, and none of the reviewer's work",
	{ timeout: TIME_LIMIT },
	async () => {
		const { checkout } = pushedBranch();
		const first = start(checkout);
		const session = await enter(await first.link());
		const { manifest } = await reviewOf(session);
		const decided = await session.call(`/api/v1/reviews/${session.reviewId}/events`, "POST", {
			operationId: "op_1",
			snapshotId: manifest.snapshotId,
			action: { kind: "decide", decision: "approve", body: "Fine." },
		});
		expect(decided.status).toBe(201);
		await first.ended("SIGINT");

		const { code, output } = await run(checkout, ["--clear-cache"]);
		expect([code, output]).toEqual([0, expect.stringContaining("are cleared")]);
		// With no snapshot left, a failed analysis has none to go back to.
		const failed = await run(checkout, [], { folder: withEngine("exit 3").folder });
		expect(failed.code).toBe(1);

		const review = await reviewOf(await enter(await start(checkout).link()));
		expect(review.decision).toMatchObject({ kind: "approve", body: "Fine.", actorId: "local" });
	},
);
