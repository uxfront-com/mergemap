import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Comparison } from "@mergemap/contracts";
import type { ChangedPath } from "@mergemap/review";
import { onTestFinished, vi } from "vitest";

import { openRepository } from "./repository";

/** A folder outside the repository, removed when the test ends. */
export function temporaryFolder(): string {
	const folder = realpathSync(mkdtempSync(join(tmpdir(), "mergemap-git-")));
	onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
	return folder;
}

/** Writes a file and the folders above it. */
export function write(folder: string, path: string, content: string | Buffer): void {
	mkdirSync(dirname(join(folder, path)), { recursive: true });
	writeFileSync(join(folder, path), content);
}

/** Writes a shell script that can be run, and returns its path. */
export function writeProgram(folder: string, path: string, script: string): string {
	write(folder, path, `#!/bin/sh\n${script}\n`);
	chmodSync(join(folder, path), 0o755);
	return join(folder, path);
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

/** A tree entry the way `git update-index --index-info` reads it. */
export interface Entry {
	mode?: string;
	/** The content of its blob, or the ID a submodule or a blob is at. */
	content?: string | Buffer;
	id?: string;
}

/** A repository a test builds with ordinary Git commands. */
export interface TestRepository {
	folder: string;
	/** Runs Git and returns what it printed, without the final newline. */
	git(...args: Array<string>): string;
	/** Writes a blob, and returns its ID. */
	blob(content: string | Buffer): string;
	/** Commits a tree of exactly these files, with no working files. Returns the commit ID. */
	commit(files: Record<string, string | Entry>, ...parents: Array<string>): string;
	/** Commits a tree given as bytes, for a path that isn't valid UTF-8. */
	commitIndex(indexInfo: Buffer, ...parents: Array<string>): string;
}

const FILE = "100644";

/** Wraps the repository in a folder. */
export function repositoryIn(folder: string): TestRepository {
	const run = (args: Array<string>, input?: string | Buffer, env = process.env) =>
		execFileSync("git", args, { cwd: folder, input, env, stdio: "pipe", maxBuffer: 2 ** 28 })
			.toString()
			.replace(/\n$/, "");
	const blob = (content: string | Buffer) => run(["hash-object", "-w", "--stdin"], content);
	const commitIndex = (indexInfo: Buffer, ...parents: Array<string>) => {
		// An index of its own leaves the checkout's alone.
		const env = { ...process.env, GIT_INDEX_FILE: join(temporaryFolder(), "index") };
		run(["update-index", "-z", "--index-info"], indexInfo, env);
		const tree = run(["write-tree"], undefined, env);
		const flags = parents.flatMap((parent) => ["-p", parent]);
		return run(["commit-tree", tree, ...flags, "-m", "change"]);
	};
	return {
		folder,
		git: (...args) => run(args),
		blob,
		commitIndex,
		commit: (files, ...parents) => {
			const lines = Object.entries(files).map(([path, file]) => {
				const {
					mode = FILE,
					content = "",
					id,
				} = typeof file === "string" ? { content: file } : file;
				return `${mode} ${id ?? blob(content)}\t${path}\0`;
			});
			return commitIndex(Buffer.from(lines.join("")), ...parents);
		},
	};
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
