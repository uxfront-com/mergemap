import { cpSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

import type { ReviewAnswer } from "../packages/api/src";
import {
	clone,
	createRepository,
	temporaryFolder,
	useHome,
	write,
	writeProgram,
} from "../packages/git/src/test-support";
import type { Entry, TestRepository } from "../packages/git/src/test-support";
import { commandFolder, enter, startCommand } from "./command";
import type { RunningCommand } from "./command";

type Files = Record<string, string | Entry>;
const RECORDS = ".mergemap/behavior";
const limit = { timeout: 60_000 };
let started: Array<RunningCommand> = [];
beforeEach(() => void useHome());
afterEach(() => {
	for (const { child } of started) {
		child.kill("SIGKILL");
	}
	started = [];
});

const record = (scope: string, owner: string, body: string) =>
	`---\nscope: ${scope}\nowner: ${owner}\n---\n\n${body}`;
const mapping = (...documents: Array<object>) => JSON.stringify({ version: 1, documents });
const common = {
	"codespace.json": JSON.stringify({
		version: 1,
		systems: [
			{ id: "core", name: "Core", subsystems: [{ id: "jobs", name: "Jobs", paths: ["src/jobs"] }] },
		],
	}),
};
const code = (value: number) => ({ "src/jobs/run.ts": `export const run = ${value};\n` });

/** A repository with `before` on `main` and `after` on the branch that is checked out. */
function repositoryOf(before: Files, after: Files): TestRepository {
	const repository = createRepository();
	const base = repository.commit({ ...common, ...code(1), ...before });
	const head = repository.commit({ ...common, ...code(2), ...after }, base);
	repository.git("update-ref", "refs/heads/main", base);
	repository.git("update-ref", "refs/heads/feature", head);
	repository.git("symbolic-ref", "HEAD", "refs/heads/feature");
	repository.git("reset", "--quiet", "--hard");
	return repository;
}

async function open(
	{ folder: cwd }: TestRepository,
	args = ["--target", "main"],
	home = temporaryFolder(),
	folder?: string,
) {
	const command = startCommand({
		cwd,
		folder,
		args: ["--no-open", ...args],
		env: { ...process.env, MERGEMAP_HOME: home },
	});
	started.push(command);
	const { call, reviewId } = await enter(await command.link());
	const review: ReviewAnswer = JSON.parse((await call(`/api/v1/reviews/${reviewId}`)).text);
	const { notices }: { notices: Array<string> } = JSON.parse(
		(await call("/api/local/launch")).text,
	);
	await command.ended("SIGINT");
	const { files, unchangedFiles } = review.manifest;
	const pathById = new Map([
		...files.map(({ fileId, newPath }) => [fileId, newPath] as const),
		...unchangedFiles.map(({ fileId, path: at }) => [fileId, at] as const),
	]);
	const changes = review.behaviorChanges.map(({ entity, sectionId, baseText, proposedText }) => [
		entity.kind,
		entity.kind === "file" ? pathById.get(entity.id) : entity.id,
		sectionId,
		baseText,
		proposedText,
	]);
	return { review, changes, notices, output: command.output() };
}

test("P1 (C1, C3, C11): each scope shows its committed wording", limit, async () => {
	const at = (word: string) => ({
		[`${RECORDS}/core.md`]: record("system", "core", `Core ${word}.\n`),
		[`${RECORDS}/jobs.md`]: record("subsystem", "jobs", `## Retries\n\nJobs ${word}.\n`),
		[`${RECORDS}/run.md`]: record("file", "src/jobs/run.ts", `## Start {#begin}\n\nRun ${word}.\n`),
	});
	const repository = repositoryOf(at("before"), at("after"));
	write(repository.folder, `${RECORDS}/core.md`, record("system", "core", "Not committed.\n"));
	write(repository.folder, ".mergemap/documents.json", "not committed");
	const { changes, notices, review } = await open(repository);
	expect(review.manifest.files.map(({ newPath, patch }) => [newPath, patch])).toContainEqual([
		`${RECORDS}/core.md`,
		"complete",
	]);
	expect(changes).toEqual([
		["system", "core", ":intro", "Core before.", "Core after."],
		["subsystem", "jobs", "retries", "Retries\n\nJobs before.", "Retries\n\nJobs after."],
		["file", "src/jobs/run.ts", "begin", "Start\n\nRun before.", "Start\n\nRun after."],
	]);
	expect(notices.join()).not.toContain(".mergemap");
});

test("P2 (C2, C4, C5, C6, C9): mapped sections keep their IDs", limit, async () => {
	const documents = mapping({ path: "docs/jobs.md", scope: "subsystem", owner: "jobs" });
	const repository = repositoryOf(
		{
			".mergemap/documents.json": documents,
			"docs/jobs.md":
				"# Jobs\n\nSame.\n\n## One\n\n1\n\n## Two\n\n2\n\n## Gone\n\nold\n\n## Kept\n\nk\n",
		},
		{
			".mergemap/documents.json": documents,
			"docs/jobs.md":
				"# Jobs\n\nSame.\n\n## Added\n\nnew\n\n## Kept\n\nk\n\n## Two\n\n2b\n\n## One\n\n1b\n",
		},
	);
	const home = temporaryFolder();
	const first = await open(repository, undefined, home);
	expect(first.changes).toEqual([
		["subsystem", "jobs", "added", null, "Added\n\nnew"],
		["subsystem", "jobs", "two", "Two\n\n2", "Two\n\n2b"],
		["subsystem", "jobs", "one", "One\n\n1", "One\n\n1b"],
		["subsystem", "jobs", "gone", "Gone\n\nold", null],
	]);
	const again = await open(repository, undefined, home);
	const elsewhere = await open(clone(repository), ["--target", "origin/main"]);
	expect(again.review.behaviorChanges).toEqual(first.review.behaviorChanges);
	expect(elsewhere.review.behaviorChanges).toEqual(first.review.behaviorChanges);
});

const good = record("subsystem", "jobs", "## Retries\n\nTwice.\n");
const path = `${RECORDS}/jobs.md`;
const unusable: Array<[string, Files, string]> = [
	["no front matter", { [path]: "## Retries\n\nTwice.\n" }, path],
	["an unknown owner", { [path]: record("subsystem", "none", "## Retries\n\nTwice.\n") }, path],
	["a section claimed twice", { [path]: good, [`${RECORDS}/more.md`]: good }, `${RECORDS}/more.md`],
	["a binary file", { [path]: { content: Buffer.from([1, 0, 2]) } }, path],
	["a symbolic link", { [path]: { mode: "120000", content: "../../codespace.json" } }, path],
	[
		"a linked record folder",
		{
			"docs/behavior/jobs.md": good,
			[RECORDS]: { mode: "120000", content: "../docs/behavior" },
		},
		RECORDS,
	],
	[
		"a linked .mergemap",
		{
			"docs/mergemap/behavior/jobs.md": good,
			".mergemap": { mode: "120000", content: "docs/mergemap" },
		},
		".mergemap",
	],
	["front matter of nested YAML", { [path]: `---\n${"? ".repeat(512)}\n---\n\nText.\n` }, path],
	["a record over 256 KiB", { [path]: record("subsystem", "jobs", "a ".repeat(2 ** 17)) }, path],
	["a broken mapping", { ".mergemap/documents.json": "{" }, ".mergemap/documents.json"],
];
test.each(unusable)("P3 (C8): %s is told and removes nothing", limit, async (_, after, named) => {
	const { changes, notices, output } = await open(repositoryOf({ [path]: good }, after));
	expect(changes).toEqual([]);
	expect(output).toContain(named);
	expect(notices.join("\n")).toContain(named);
});

test("P3 (C8): a linked folder of records is told and removes nothing", limit, async () => {
	const nested = `${RECORDS}/jobs`;
	const { changes, notices, output } = await open(
		repositoryOf(
			{ [`${nested}/retries.md`]: good },
			{ "docs/jobs/retries.md": good, [nested]: { mode: "120000", content: "../../docs/jobs" } },
		),
	);
	expect(changes).toEqual([]);
	expect(output).toContain(nested);
	expect(notices.join("\n")).toContain(nested);
});

test("P4 (C7): changed code with the same wording has no change", limit, async () => {
	const { changes, notices } = await open(repositoryOf({ [path]: good }, { [path]: good }));
	expect(changes).toEqual([]);
	expect(notices.join()).not.toContain(".mergemap");
});

test.each(["*a_ ", ">", "[a](", "<!-- ", "{# "])(
	"P5 (C8): 250 KiB of %j is read like any other text",
	limit,
	async (unit) => {
		const body = (last: string) =>
			`## Retries\n\n${unit.repeat(256_000 / unit.length)}\n\n${last}\n`;
		const at = (last: string) => ({ [path]: record("subsystem", "jobs", body(last)) });
		const start = performance.now();
		const { changes } = await open(repositoryOf(at("Before."), at("After.")));
		expect(performance.now() - start).toBeLessThan(15_000);
		expect(changes.map(([kind, owner, section]) => [kind, owner, section])).toEqual([
			["subsystem", "jobs", "retries"],
		]);
	},
);

const idle = (word: string) => ({
	"src/jobs/idle.ts": "export const idle = 1;\n",
	[`${RECORDS}/idle.md`]: record("file", "src/jobs/idle.ts", `Waits ${word}.\n`),
});

test(
	"P6 (C1): the wording of a file whose code stays the same shows, on a listed file",
	limit,
	async () => {
		const { changes, review } = await open(repositoryOf(idle("once"), idle("twice")));
		expect(changes).toEqual([
			["file", "src/jobs/idle.ts", ":intro", "Waits once.", "Waits twice."],
		]);
		expect(review.manifest.unchangedFiles).toMatchObject([
			{ path: "src/jobs/idle.ts", ownerIds: ["jobs"] },
		]);
	},
);

test.each([
	[6, "1 more problem with descriptions: see the terminal."],
	[7, "2 more problems with descriptions: see the terminal."],
])(
	"C8: of %i problems, the page has the first 5 and the terminal all",
	limit,
	async (count, more) => {
		const broken = Array.from({ length: count }, (_, index) => `${RECORDS}/${index}.md`);
		const files = Object.fromEntries(broken.map((at) => [at, "No front matter.\n"]));
		const { notices, output } = await open(repositoryOf({}, files));
		expect(broken.filter((at) => output.includes(at))).toEqual(broken);
		expect(broken.filter((at) => notices.join().includes(at))).toEqual(broken.slice(0, 5));
		expect(notices.at(-1)).toBe(more);
	},
);

test("an earlier review keeps its own wording, and none of the new problems", limit, async () => {
	const repository = repositoryOf({}, { [path]: good });
	const home = temporaryFolder();
	const first = await open(repository, undefined, home);
	expect(first.changes).toEqual([["subsystem", "jobs", "retries", null, "Retries\n\nTwice."]]);

	const head = repository.commit({ ...common, ...code(3), [path]: "Broken.\n" }, "HEAD");
	repository.git("reset", "--quiet", "--hard", head);
	const folder = join(temporaryFolder(), "dist");
	cpSync(commandFolder, folder, { recursive: true });
	const [engine = ""] = globSync("*/mergemap-engine", { cwd: folder });
	writeProgram(folder, engine, "exit 3");
	const later = await open(repository, undefined, home, folder);
	expect(later.output).toContain("This is the earlier review");
	expect(later.output).toContain(path);
	expect(later.review.behaviorChanges).toEqual(first.review.behaviorChanges);
	expect(later.notices.join()).not.toContain(path);
});

const subsystem = (id: string) => ({ id, name: id, paths: [] });

test("C12: the examples of the guide give what it says", limit, async () => {
	const guide = readFileSync(join(import.meta.dirname, "../docs/behavior-descriptions.md"), "utf8");
	const example = (language: string): string =>
		new RegExp(`^\`\`\`${language}\\n([^]*?)^\`\`\`$`, "m").exec(guide)?.[1] ?? "";
	const owners = {
		"codespace.json": JSON.stringify({
			version: 1,
			systems: [
				{ id: "core", name: "Core", subsystems: [subsystem("execution"), subsystem("queues")] },
			],
		}),
	};
	const { changes, notices } = await open(
		repositoryOf(owners, {
			...owners,
			[`${RECORDS}/any-name.md`]: example("markdown"),
			".mergemap/documents.json": example("json"),
			"docs/queues.md": "---\ntitle: Queues\n---\n\n# Queues\n\n## A failed step\n\nWaits.\n",
		}),
	);
	expect(changes).toEqual([
		["subsystem", "execution", ":intro", null, "Runs the steps of a workflow."],
		[
			"subsystem",
			"execution",
			"retries",
			null,
			"Retries\n\nA failed step runs again, 4 times at most.",
		],
		["subsystem", "queues", "a-failed-step", null, "A failed step\n\nWaits."],
	]);
	expect(notices.join()).not.toContain(".mergemap");
});

test("C8: a branch that is pushed has the notices too", limit, async () => {
	const repository = repositoryOf({}, { [`${RECORDS}/bad.md`]: "x" });
	repository.git("update-ref", "refs/remotes/origin/feature", "HEAD");
	const { notices } = await open(repository);
	expect(notices.join()).toContain("bad.md");
	expect(notices.join()).not.toContain("isn't pushed");
});
