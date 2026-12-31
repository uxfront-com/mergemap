import {
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { clone, temporaryFolder, useHome } from "@mergemap/git/test-support";
import { beforeEach, expect, test } from "vitest";

import { readBinding, removeBindings, saveBinding } from "./bindings";
import type { Binding } from "./bindings";
import { firstRun, PULL, REPOSITORY, setUp } from "./share-support";
import type { Run } from "./share-support";

beforeEach(() => {
	useHome();
});

const isShared = ({ sharing }: Run): boolean => "service" in sharing;
const destination = `Sharing with Personal, project Widgets, as Ada: ${REPOSITORY} #${PULL}.`;

test("C4: a second run and a second worktree ask nothing, and print the destination", async () => {
	const { run, checkout, head } = await setUp();
	await run({ answers: firstRun });
	const worktree = join(temporaryFolder(), "worktree");
	checkout.git("worktree", "add", "--quiet", "--detach", worktree, head);

	for (const folder of [checkout.folder, worktree]) {
		for (const answers of [[], undefined]) {
			const again = await run({ folder, answers });
			expect(isShared(again)).toBe(true);
			expect(again.questions).toEqual([]);
			expect(again.lines).toContain(destination);
		}
	}
});

test("C4: another clone of the same remote has no binding until its own reviewer confirms", async () => {
	const { run, checkout } = await setUp();
	await run({ answers: firstRun });
	const other = clone(checkout);
	other.git("remote", "set-url", "origin", `git@github.com:${REPOSITORY}.git`);

	const silent = await run({ folder: other.folder });
	expect(isShared(silent)).toBe(false);
	expect(silent.output()).toContain("no confirmed destination");
	const asked = await run({ folder: other.folder, answers: [1, true] });
	expect(asked.questions).toHaveLength(2);
	expect(isShared(asked)).toBe(true);
	expect(isShared(await run({ folder: other.folder }))).toBe(true);
	expect(isShared(await run())).toBe(true);
});

test("C4: a new clone at the same path has no binding", async () => {
	const { run, checkout } = await setUp();
	await run({ answers: firstRun });
	const again = clone(checkout);
	again.git("remote", "set-url", "origin", `git@github.com:${REPOSITORY}.git`);
	rmSync(checkout.folder, { recursive: true });
	renameSync(again.folder, checkout.folder);

	const silent = await run();
	expect(isShared(silent)).toBe(false);
	expect(silent.output()).toContain("no confirmed destination");
});

const commits = { targetTip: "a".repeat(40), base: "b".repeat(40), head: "c".repeat(64) };
const binding: Binding = {
	service: "https://service.test",
	accountId: "user_1",
	workspaceId: "workspace_1",
	remote: "github.com/acme/widgets",
	projectId: "project_1",
	projectName: "Widgets",
	workspaceName: "Personal",
	projectRepositoryId: "binding_1",
	repository: REPOSITORY,
	policy: "metadata-only",
	offered: "structured-evidence",
	pulls: { rev_1: { number: 12, pinned: commits }, rev_2: { number: 13 } },
};

/** A saved binding, and the file it's in. */
function saved() {
	const directory = join(temporaryFolder(), "data");
	const commonFolder = temporaryFolder();
	saveBinding(directory, commonFolder, binding);
	const folder = join(directory, "bindings");
	const [name = ""] = readdirSync(folder);
	return { directory, commonFolder, folder, path: join(folder, name) };
}

test("a binding is read back as it was saved, from a file only its owner can read", () => {
	const { directory, commonFolder, folder, path } = saved();
	expect(readBinding(directory, commonFolder, binding)).toEqual(binding);
	expect([statSync(folder).mode & 0o777, statSync(path).mode & 0o777]).toEqual([0o700, 0o600]);
	expect(readdirSync(folder)).toHaveLength(1);
	saveBinding(directory, commonFolder, { ...binding, pulls: {} });
	expect(readBinding(directory, commonFolder, binding)?.pulls).toEqual({});
	expect(readdirSync(folder)).toHaveLength(1);
});

test.each(["service", "accountId", "workspaceId", "remote"] as const)(
	"a binding is for its own %s only",
	(name) => {
		const { directory, commonFolder } = saved();
		expect(readBinding(directory, commonFolder, { ...binding, [name]: "another" })).toBeUndefined();
	},
);

test.each([
	["nothing", ""],
	["half of it", '{"service":"https://serv'],
	["null", "null"],
	["a list", "[]"],
	["a policy nobody knows", { policy: "everything" }],
	["no policy that was offered", { offered: undefined }],
	["an ID that is no text", { projectId: 1 }],
	["no pull requests", { pulls: null }],
	["a pull request with a made-up number", { pulls: { rev_1: { number: "12" } } }],
	["a negative pull request", { pulls: { rev_1: { number: -1 } } }],
	["a number in the place of a pull request", { pulls: { rev_1: 12 } }],
	["null for a pull request", { pulls: { rev_1: null } }],
	["null for the commits", { pulls: { rev_1: { number: 12, pinned: null } } }],
	["no base", { pulls: { rev_1: { number: 12, pinned: { ...commits, base: undefined } } } }],
	[
		"an option for a base",
		{ pulls: { rev_1: { number: 12, pinned: { ...commits, base: "--all" } } } },
	],
	[
		"a branch for a head",
		{ pulls: { rev_1: { number: 12, pinned: { ...commits, head: "main" } } } },
	],
	[
		"a short target",
		{ pulls: { rev_1: { number: 12, pinned: { ...commits, targetTip: "abc" } } } },
	],
	["another folder's inode", { inode: "1" }],
	["another folder's time", { created: "1" }],
])("a file that holds %s is no binding", (_, content) => {
	const { directory, commonFolder, path } = saved();
	const held = JSON.parse(readFileSync(path, "utf8"));
	writeFileSync(
		path,
		typeof content === "string" ? content : JSON.stringify({ ...held, ...content }),
	);
	expect(readBinding(directory, commonFolder, binding)).toBeUndefined();
});

test("a folder in the place of the file is no binding", () => {
	const { directory, commonFolder, path } = saved();
	rmSync(path);
	mkdirSync(path);
	expect(readBinding(directory, commonFolder, binding)).toBeUndefined();
});

test("removes every binding, also when there's none", () => {
	const { directory, commonFolder } = saved();
	removeBindings(directory);
	expect(readBinding(directory, commonFolder, binding)).toBeUndefined();
	expect(() => removeBindings(directory)).not.toThrow();
});
