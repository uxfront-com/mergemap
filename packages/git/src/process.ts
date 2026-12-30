import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import { devNull } from "node:os";
import { delimiter, isAbsolute, join, resolve, sep } from "node:path";

import { GitError } from "./error";

/** How long one call may take before it counts as hung. */
export const TIME_LIMIT_MS = 120_000;

/** What one call ended with. The status is null when a signal ended it. */
interface Exit {
	status: number | null;
	stderr: string;
}

/** The installed Git, run in one folder. Nothing the repository supplies runs. */
export interface Git {
	/** Runs a command whose exit status is part of the answer. */
	attempt(args: Array<string>): Promise<Exit & { stdout: Buffer }>;
	/** Runs a command that has to succeed, and returns what it printed. */
	read(args: Array<string>, input?: string): Promise<Buffer>;
	/** Runs a command that has to succeed, and hands over its output as it arrives. */
	stream(args: Array<string>, input: string, receive: (chunk: Buffer) => void): Promise<void>;
}

/** Settings that win over the repository's own, each of which could run a program or hide a file. */
const settings = [
	"core.fsmonitor=false",
	`core.hooksPath=${devNull}`,
	// macOS would rewrite a decomposed accent in a path, and then not find the file.
	"core.precomposeunicode=false",
	"advice.graftFileDeprecated=false",
].flatMap((setting) => ["-c", setting]);

const variables = {
	// A missing blob is reported, never fetched.
	GIT_NO_LAZY_FETCH: "1",
	GIT_ALLOW_PROTOCOL: "none",
	// An object ID gives that object and its real parents.
	GIT_NO_REPLACE_OBJECTS: "1",
	GIT_GRAFT_FILE: devNull,
	// A path is a path, also when it begins with a colon.
	GIT_LITERAL_PATHSPECS: "1",
	GIT_OPTIONAL_LOCKS: "0",
	GIT_TERMINAL_PROMPT: "0",
};

/** The caller's environment without its `GIT_*` variables, which could name another repository. */
function environment(): NodeJS.ProcessEnv {
	const kept = Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"));
	return { ...Object.fromEntries(kept), ...variables };
}

async function isProgram(path: string): Promise<boolean> {
	try {
		await access(path, constants.X_OK);
		return (await stat(path)).isFile();
	} catch {
		// A folder on `PATH` that has no such program, or isn't there, is an ordinary one to pass over.
		return false;
	}
}

/** Where a package manager puts the programs of a project's dependencies, first on `PATH`. */
const dependencyPrograms = sep + join("node_modules", ".bin");

/**
 * Where a program is: the first with its name on `PATH` that isn't in a folder the checkout could
 * supply, like `node_modules/.bin`. Nothing when there is none.
 */
export async function findProgram(name: string): Promise<string | undefined> {
	for (const folder of (process.env.PATH ?? "").split(delimiter)) {
		if (!isAbsolute(folder) || resolve(folder).endsWith(dependencyPrograms)) {
			continue;
		}
		const program = join(folder, name);
		if (await isProgram(program)) {
			return program;
		}
	}
	return undefined;
}

const cannotStart = (error: unknown): GitError =>
	new GitError("failed", `Git could not be started: ${String(error)}`);

function start(
	program: string,
	args: Array<string>,
	env: NodeJS.ProcessEnv,
	input: string,
	receive: (chunk: Buffer) => void,
): Promise<Exit> {
	return new Promise((settle, reject) => {
		let child: ChildProcessWithoutNullStreams;
		try {
			child = spawn(program, args, { env });
		} catch (error) {
			// Node throws for arguments that are too long, and emits its other reasons.
			reject(cannotStart(error));
			return;
		}
		child.on("error", (error) => reject(cannotStart(error)));
		if (child.pid === undefined) {
			// The error event says why, and the streams may not exist.
			return;
		}
		const stop = (error: unknown) => {
			clearTimeout(timer);
			child.kill("SIGKILL");
			child.stdout.destroy();
			child.stderr.destroy();
			reject(error);
		};
		const timer = setTimeout(
			() =>
				stop(new GitError("timed-out", `Git gave no answer in ${TIME_LIMIT_MS / 1000} seconds.`)),
			TIME_LIMIT_MS,
		);
		const stderr: Array<Buffer> = [];
		child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
		child.stdout.on("data", (chunk: Buffer) => {
			try {
				receive(chunk);
			} catch (error) {
				stop(error);
			}
		});
		// Git closes its input early when it fails, and its exit status then says so.
		child.stdin.on("error", () => {});
		child.stdin.end(input);
		child.on("close", (status) => {
			clearTimeout(timer);
			settle({ status, stderr: Buffer.concat(stderr).toString().trim() });
		});
	});
}

/** The version a partial clone needs: earlier ones end at a missing blob and don't report it. */
const partialCloneVersion = [2, 45] as const;
const oldestVersion = [2, 34] as const;

/**
 * Checks what `git version` printed against the oldest version this package supports.
 *
 * @throws GitError `git-too-old` when the version is older, or can't be read.
 */
export function checkVersion(printed: string, isPartialClone: boolean): void {
	const [major, minor] = isPartialClone ? partialCloneVersion : oldestVersion;
	const found = /^git version (?<major>\d+)\.(?<minor>\d+)/.exec(printed)?.groups;
	const foundMajor = Number(found?.major);
	if (foundMajor > major || (foundMajor === major && Number(found?.minor) >= minor)) {
		return;
	}
	const subject = isPartialClone ? "A partial clone" : "Mergemap";
	throw new GitError(
		"git-too-old",
		`${subject} needs Git ${major}.${minor} or later, and this one is "${printed.trim()}".`,
	);
}

/**
 * Finds the installed Git and checks that it can read the repository at a folder.
 *
 * @throws GitError `git-missing`, `git-too-old` or `not-a-repository`.
 */
export async function openGit(directory: string): Promise<Git> {
	const program = await findProgram("git");
	if (program === undefined) {
		throw new GitError("git-missing", "Git isn't installed, or its folder isn't on PATH.");
	}
	const env = environment();
	const folder = resolve(directory);
	const run = (args: Array<string>, input: string, receive: (chunk: Buffer) => void) =>
		start(program, ["-C", folder, ...settings, ...args], env, input, receive);

	const stream: Git["stream"] = async (args, input, receive) => {
		const { status, stderr } = await run(args, input, receive);
		if (status !== 0) {
			throw new GitError("failed", `git ${args[0]} failed: ${stderr || `exit status ${status}`}`);
		}
	};
	const git: Git = {
		attempt: async (args) => {
			const chunks: Array<Buffer> = [];
			const exit = await run(args, "", (chunk) => chunks.push(chunk));
			return { ...exit, stdout: Buffer.concat(chunks) };
		},
		read: async (args, input = "") => {
			const chunks: Array<Buffer> = [];
			await stream(args, input, (chunk) => chunks.push(chunk));
			return Buffer.concat(chunks);
		},
		stream,
	};

	const requireSuccess = ({ status, stdout, stderr }: Exit & { stdout: Buffer }): string => {
		if (status !== 0) {
			throw new GitError(
				"not-a-repository",
				`${folder} can't be opened as a Git repository: ${stderr}`,
			);
		}
		return stdout.toString();
	};
	// A folder that isn't there already fails here.
	const version = requireSuccess(await git.attempt(["version"]));
	requireSuccess(await git.attempt(["rev-parse", "--git-dir"]));
	const promisors = await git.attempt([
		"config",
		"--get-regexp",
		String.raw`^(remote\..*\.promisor|extensions\.partialclone)$`,
	]);
	checkVersion(version, promisors.status === 0);
	return git;
}
