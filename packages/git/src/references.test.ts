import { realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, expect, test, vi } from "vitest";

import { findProgram, openRepository } from "./index";
import { clone, createRepository, temporaryFolder, useHome, writeProgram } from "./test-support";

beforeEach(() => {
	useHome();
});

/** A repository with one commit on `main`, checked out. */
function source() {
	const repository = createRepository();
	repository.git("commit", "--quiet", "--allow-empty", "-m", "first");
	return repository;
}

test("C1: gives the full name of a ref, and none for a commit that goes by no name", async () => {
	const repository = source();
	repository.git("branch", "feature/one");
	repository.git("tag", "v1");
	const checkout = clone(repository);
	const { refName, resolve } = await openRepository(checkout.folder);

	expect(await refName("HEAD")).toBe("refs/heads/main");
	expect(await refName("main")).toBe("refs/heads/main");
	expect(await refName("origin/feature/one")).toBe("refs/remotes/origin/feature/one");
	expect(await refName("origin")).toBe("refs/remotes/origin/main");
	expect(await refName("v1")).toBe("refs/tags/v1");
	expect(await refName(await resolve("HEAD"))).toBeUndefined();
	expect(await refName("HEAD~0")).toBeUndefined();
	checkout.git("checkout", "--quiet", "--detach");
	expect(await refName("HEAD")).toBeUndefined();
	for (const revision of ["absent", "--all", ""]) {
		await expect(refName(revision)).rejects.toMatchObject({ code: "unknown-revision" });
	}
});

test("C1: finds a remote's default branch, and guesses only when one name is there", async () => {
	const repository = source();
	repository.git("branch", "trunk");
	const checkout = clone(repository);
	const { defaultBranch, remotes } = await openRepository(checkout.folder);

	expect(await remotes()).toEqual(["origin"]);
	checkout.git("remote", "set-head", "origin", "trunk");
	expect(await defaultBranch("origin")).toBe("refs/remotes/origin/trunk");
	// The record is still there, and the branch it names isn't.
	checkout.git("update-ref", "-d", "refs/remotes/origin/trunk");
	expect(await defaultBranch("origin")).toBe("refs/remotes/origin/main");
	checkout.git("remote", "set-head", "origin", "--delete");
	expect(await defaultBranch("origin")).toBe("refs/remotes/origin/main");
	checkout.git("update-ref", "refs/remotes/origin/master", "HEAD");
	expect(await defaultBranch("origin")).toBeUndefined();
	checkout.git("update-ref", "-d", "refs/remotes/origin/main");
	expect(await defaultBranch("origin")).toBe("refs/remotes/origin/master");
	expect(await defaultBranch("absent")).toBeUndefined();
});

test("C14: gives a remote's address as the repository has it, whatever the user rewrites", async () => {
	useHome(
		'[url "ssh://git@mirror.test/"]\n\tinsteadOf = https://example.test/\n[remote "absent"]\n\turl = https://user.test/x\n',
	);
	const repository = source();
	repository.git("remote", "add", "origin", "https://example.test/team/project.git");
	repository.git("remote", "set-url", "--add", "origin", "https://example.test/second.git");
	repository.git("remote", "add", "bare", "https://example.test/other.git");
	repository.git("config", "--unset", "remote.bare.url");
	const { remoteAddress } = await openRepository(repository.folder);

	// The control: Git itself rewrites it.
	expect(repository.git("remote", "get-url", "origin")).toBe(
		"ssh://git@mirror.test/team/project.git",
	);
	expect(await remoteAddress("origin")).toBe("https://example.test/team/project.git");
	expect(await remoteAddress("bare")).toBeUndefined();
	expect(await remoteAddress("absent")).toBeUndefined();
});

test("C14: gives one common folder for every worktree", async () => {
	const repository = source();
	const worktree = join(temporaryFolder(), "worktree");
	repository.git("worktree", "add", "--quiet", "--detach", worktree);

	const folder = realpathSync(join(repository.folder, ".git"));
	expect(await (await openRepository(repository.folder)).commonFolder()).toBe(folder);
	expect(await (await openRepository(worktree)).commonFolder()).toBe(folder);
	const link = join(temporaryFolder(), "link");
	symlinkSync(repository.folder, link);
	expect(await (await openRepository(link)).commonFolder()).toBe(folder);
});

test("C5: a commit is pushed once a remote-tracking branch contains it", async () => {
	const repository = source();
	repository.git("config", "receive.denyCurrentBranch", "ignore");
	const checkout = clone(repository);
	const { isPushed, resolve } = await openRepository(checkout.folder);
	const first = await resolve("HEAD");
	checkout.git("commit", "--quiet", "--allow-empty", "-m", "second");
	const second = await resolve("HEAD");

	expect(await isPushed(first)).toBe(true);
	expect(await isPushed(second)).toBe(false);
	checkout.git("push", "--quiet", "origin", "HEAD:other");
	expect(await isPushed(second)).toBe(true);
	await expect(isPushed("--all")).rejects.toMatchObject({ code: "unknown-revision" });
});

test("C6: finds a program on PATH, and never in a project's dependencies", async () => {
	const folder = temporaryFolder();
	writeProgram(folder, "node_modules/.bin/tool", "");
	const installed = writeProgram(folder, "bin/tool", "");
	vi.stubEnv("PATH", [join(folder, "node_modules/.bin"), join(folder, "bin")].join(":"));

	expect(await findProgram("tool")).toBe(installed);
	expect(await findProgram("absent")).toBeUndefined();
});
