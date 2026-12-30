import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// The part of the test support that needs no Vitest, so Playwright's tests can use it too.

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

/** Wraps the repository in a folder. Git runs with the process's own environment, or a given one. */
export function repositoryIn(folder: string, given?: NodeJS.ProcessEnv): TestRepository {
	const run = (args: Array<string>, input?: string | Buffer, env = given ?? process.env) =>
		execFileSync("git", args, { cwd: folder, input, env, stdio: "pipe", maxBuffer: 2 ** 28 })
			.toString()
			.replace(/\n$/, "");
	const blob = (content: string | Buffer) => run(["hash-object", "-w", "--stdin"], content);
	const commitIndex = (indexInfo: Buffer, ...parents: Array<string>) => {
		// An index of its own leaves the checkout's alone.
		const own = mkdtempSync(join(tmpdir(), "mergemap-index-"));
		const env = { ...(given ?? process.env), GIT_INDEX_FILE: join(own, "index") };
		run(["update-index", "-z", "--index-info"], indexInfo, env);
		const tree = run(["write-tree"], undefined, env);
		rmSync(own, { recursive: true });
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
