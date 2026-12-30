import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Comparison } from "@mergemap/contracts";
import type { ChangedPath } from "@mergemap/review";
import { onTestFinished, vi } from "vitest";

import { repositoryIn, write } from "./made-repository";
import type { TestRepository } from "./made-repository";
import { openRepository } from "./repository";

export { repositoryIn, write, writeProgram } from "./made-repository";
export type { Entry, TestRepository } from "./made-repository";

/** A folder outside the repository, removed when the test ends. */
export function temporaryFolder(): string {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "mergemap-git-")));
	onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
	return folder;
}

/** Makes `home` the user's own folder, so the tests never read the real Git configuration. */
export function useHome(configuration = ""): string {
	const home = temporaryFolder();
	write(
		home,
		".gitconfig",
		`[user]\n\tname = Test\n\temail = test@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgSign = false\n[protocol "file"]\n\tallow = always\n${configuration}`,
	);
	vi.stubEnv("HOME", home);
	vi.stubEnv("XDG_CONFIG_HOME", join(home, ".config"));
	vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	return home;
}

/** An empty repository. */
export function createRepository(...options: Array<string>): TestRepository {
	const folder = join(temporaryFolder(), "checkout");
	execFileSync("git", ["init", "--quiet", ...options, folder], { stdio: "pipe" });
	return repositoryIn(folder);
}

/** Whether a command succeeds in a folder. */
export function succeeds(folder: string, command: string, ...args: Array<string>): boolean {
	return spawnSync(command, args, { cwd: folder, stdio: "pipe" }).status === 0;
}

/** Clones a repository through the file protocol, so `--depth` and `--filter` count. */
export function clone(source: TestRepository, ...options: Array<string>): TestRepository {
	const folder = join(temporaryFolder(), "clone");
	const url = `file://${source.folder}`;
	source.git("clone", "--quiet", ...options, url, folder);
	return repositoryIn(folder);
}

/** A comparison of two commits, as the snapshot will record it. */
export const comparisonOf = (base: string, head: string): Comparison => ({
	id: "cmp_1",
	repositoryId: "repo_1",
	targetTip: base,
	base,
	head,
	method: "merge-base",
	permissions: { base: "full", head: "full" },
	engineVersion: "0.1.0",
	configurationVersion: "1",
	schemaVersion: "2.0.0",
});

/** The changes between two commits, as the package lists them. */
export async function changesIn(
	folder: string,
	base: string,
	head: string,
): Promise<Array<ChangedPath>> {
	return (await openRepository(folder)).changes(comparisonOf(base, head));
}

/** Each entry in a few words, like `renamed old.ts > new.ts`, sorted. */
export function summary(changes: Array<ChangedPath>): Array<string> {
	return changes
		.map(({ status, oldPath, newPath }) =>
			status === "renamed"
				? `${status} ${oldPath} > ${newPath}`
				: `${status} ${newPath ?? oldPath}`,
		)
		.sort();
}

/** `count` lines that no other name's lines equal. */
export const lines = (name: string, count: number): string =>
	Array.from({ length: count }, (_, index) => `${name} line ${index}\n`).join("");

const LINK = "120000";
const SUBMODULE = "160000";

/** A repository whose two commits differ in every way C5 names. */
export function everyKindOfChange(...options: Array<string>) {
	const repository = createRepository(...options);
	const digits = options.includes("--object-format=sha256") ? 64 : 40;
	const text = lines("kept", 10);
	const base = repository.commit({
		"same.txt": "same\n",
		"modified.txt": "before\n",
		"removed.txt": "only in the base\n",
		"moved/from.txt": lines("moved", 10),
		"edited/from.txt": text,
		"mode.sh": "echo\n",
		"image.bin": { content: Buffer.from([1, 0, 2]) },
		link: { mode: LINK, content: "same.txt" },
		"becomes-link": "a file\n",
		module: { mode: SUBMODULE, id: "1".repeat(digits) },
	});
	const head = repository.commit(
		{
			"same.txt": "same\n",
			"modified.txt": "after\n",
			"added.txt": "only in the head\n",
			"moved/to.txt": lines("moved", 10),
			"edited/to.txt": `${text}one more\n`,
			"mode.sh": { mode: "100755", content: "echo\n" },
			"image.bin": { content: Buffer.from([1, 0, 3]) },
			link: { mode: LINK, content: "added.txt" },
			"becomes-link": { mode: LINK, content: "same.txt" },
			module: { mode: SUBMODULE, id: "2".repeat(digits) },
			"empty.txt": "",
		},
		base,
	);
	return { repository, base, head };
}
