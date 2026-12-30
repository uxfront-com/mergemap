import { openRepository } from "@mergemap/git";
import { createRepository, useHome } from "@mergemap/git/test-support";
import { beforeEach, expect, test, vi } from "vitest";

import { repositoryIdOf } from "./identity";
import { chooseComparison } from "./revisions";

beforeEach(() => {
	useHome();
	vi.spyOn(process.stdout, "write").mockReturnValue(true);
	return () => vi.restoreAllMocks();
});

/** A repository whose `feature` is ahead of every remote branch given, each remote with its address. */
function withRemotes(branches: Array<{ remote: string; branch: string }>) {
	const repository = createRepository();
	repository.git("commit", "--quiet", "--allow-empty", "-m", "first");
	for (const { remote, branch } of branches) {
		// `git remote add` refuses some of these names, and a configuration may hold them.
		repository.git("config", `remote.${remote}.url`, `https://example.test/${remote}.git`);
		repository.git("update-ref", `refs/remotes/${remote}/${branch}`, "HEAD");
	}
	repository.git("checkout", "--quiet", "-b", "feature");
	repository.git("commit", "--quiet", "--allow-empty", "-m", "second");
	return repository;
}

/** Which remote's address a comparison with a target goes by. */
async function remoteUsed(
	{ folder }: ReturnType<typeof withRemotes>,
	remotes: Array<string>,
	target?: string,
) {
	const { repositoryId } = await chooseComparison(await openRepository(folder), {
		target,
		head: "HEAD",
		base: undefined,
	});
	return remotes.find(
		(remote) => repositoryIdOf(`https://example.test/${remote}.git`, folder) === repositoryId,
	);
}

test("C14: a review goes by the remote its target is on, also when one's name starts another's", async () => {
	const remotes = ["origin", "team", "team/x"];
	const repository = withRemotes(remotes.map((remote) => ({ remote, branch: "main" })));
	const used = (target?: string) => remoteUsed(repository, remotes, target);

	expect(await used("team/x/main")).toBe("team/x");
	expect(await used("team/main")).toBe("team");
	// A local branch is on no remote, so the main one counts.
	expect(await used("main")).toBe("origin");
	expect(await used()).toBe("origin");
});

test("C1: with several remotes and no origin, the target has to be named", async () => {
	const remotes = ["one", "two"];
	const repository = withRemotes(remotes.map((remote) => ({ remote, branch: "main" })));

	await expect(remoteUsed(repository, remotes)).rejects.toThrow("Name it, like --target main.");
	expect(await remoteUsed(repository, remotes, "two/main")).toBe("two");
	// With no remote that counts, the repository goes by its own folder.
	expect(await remoteUsed(repository, remotes, "main")).toBeUndefined();
});
