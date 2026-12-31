import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { pullRequestsAt } from "./pull-requests";
import { createRepository, temporaryFolder, useHome, writeProgram } from "./test-support";

const ADDRESS = "ssh://git@github.com/acme/widgets.git";

let bin: string;

beforeEach(() => {
	useHome();
	bin = temporaryFolder();
	vi.stubEnv("PATH", [bin, process.env.PATH].join(delimiter));
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
});

/** Puts a program in place of `ssh`. */
const connectWith = (script: string) => writeProgram(bin, "ssh", script);

/** A remote with three pull requests, two of them at one commit. */
function remote() {
	const repository = createRepository("--bare");
	const base = repository.commit({ "a.txt": "a\n" });
	const head = repository.commit({ "a.txt": "b\n" }, base);
	const other = repository.commit({ "a.txt": "c\n" }, base);
	for (const [name, commit] of [
		["pull/12/head", head],
		["pull/7/head", head],
		["pull/8/head", other],
		["pull/8/merge", base],
		["heads/main", base],
	] as const) {
		repository.git("update-ref", `refs/${name}`, commit);
	}
	connectWith(
		`exec git-upload-pack "${repository.folder}" 2>/dev/null || exec git upload-pack "${repository.folder}"`,
	);
	return { repository, base, head, other };
}

test("C9: finds none, one or several pull requests at a commit, and no other ref", async () => {
	const { base, head, other } = remote();
	expect(await pullRequestsAt(ADDRESS, base)).toEqual([]);
	expect(await pullRequestsAt(ADDRESS, other)).toEqual([8]);
	expect(await pullRequestsAt(ADDRESS, head)).toEqual([7, 12]);
});

test("C9: a remote that refuses, that isn't there or that no protocol allows can't be asked", async () => {
	const { repository, head } = remote();
	connectWith("exit 255");
	expect(await pullRequestsAt(ADDRESS, head)).toBeUndefined();
	expect(await pullRequestsAt("https://127.0.0.1:1/acme/widgets.git", head)).toBeUndefined();
	expect(await pullRequestsAt(`file://${repository.folder}`, head)).toBeUndefined();
	expect(await pullRequestsAt("ext::sh -c true", head)).toBeUndefined();
	expect(await pullRequestsAt("--upload-pack=true", head)).toBeUndefined();
	vi.stubEnv("PATH", bin);
	expect(await pullRequestsAt(ADDRESS, head)).toBeUndefined();
});

test("C9: a program that the repository's own settings name never runs", async () => {
	const { head } = remote();
	const folder = temporaryFolder();
	const planted = writeProgram(folder, "planted", `touch "${folder}/ran"; exit 1`);
	const checkout = createRepository();
	checkout.git("config", "core.sshCommand", planted);
	checkout.git("config", "credential.helper", `!${planted}`);
	checkout.git("config", `url.ext::${planted}.insteadOf`, "ssh://git@github.com/");
	const before = process.cwd();
	process.chdir(checkout.folder);
	onTestFinished(() => process.chdir(before));
	vi.stubEnv("GIT_SSH_COMMAND", planted);
	vi.stubEnv("GIT_DIR", join(checkout.folder, ".git"));

	expect(await pullRequestsAt(ADDRESS, head)).toEqual([7, 12]);
	expect(existsSync(join(folder, "ran"))).toBe(false);
});

test("C9: it has no terminal, and nothing that would ask for a password", async () => {
	const { head } = remote();
	const seen = join(temporaryFolder(), "seen");
	vi.stubEnv("GIT_ASKPASS", "/bin/false");
	connectWith(
		`{ (: < /dev/tty) 2>/dev/null && echo terminal; echo "[$GIT_ASKPASS] $GIT_TERMINAL_PROMPT $GCM_INTERACTIVE $SSH_ASKPASS_REQUIRE"; } > "${seen}"; exit 1`,
	);
	await pullRequestsAt(ADDRESS, head);
	expect(readFileSync(seen, "utf8")).toBe("[] 0 never never\n");
});

const isRunning = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** Puts a program in place of `ssh` that never answers, and gives its process once it runs. */
function hang() {
	const file = join(temporaryFolder(), "pid");
	connectWith(`echo $$ > "${file}"; exec sleep 60`);
	return async () => {
		await expect.poll(() => existsSync(file) && readFileSync(file, "utf8")).toMatch(/\d+\n/);
		return Number(readFileSync(file, "utf8"));
	};
}

test("C9: a remote that never answers is given up, with every process it started", async () => {
	const pid = hang();
	expect(await pullRequestsAt(ADDRESS, "a".repeat(40), { timeLimit: 1500 })).toBeUndefined();
	const started = await pid();
	await expect.poll(() => isRunning(started)).toBe(false);
});

test("an aborted signal ends the question, and says so", async () => {
	const pid = hang();
	const controller = new AbortController();
	const asked = pullRequestsAt(ADDRESS, "a".repeat(40), { signal: controller.signal });
	const started = await pid();
	controller.abort(new Error("Stopped."));
	await expect(asked).rejects.toThrow("Stopped.");
	await expect.poll(() => isRunning(started)).toBe(false);

	await expect(pullRequestsAt(ADDRESS, "a", { signal: controller.signal })).rejects.toThrow(
		"Stopped.",
	);
});
