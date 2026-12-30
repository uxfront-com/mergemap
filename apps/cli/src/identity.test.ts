import { expect, test } from "vitest";

import { remoteKey, repositoryIdOf, reviewIdOf } from "./identity";

const from = "/work/checkout";
const keyOf = (address: string): string => remoteKey(address, from);

test.each([
	"https://github.com/Team/Project.git",
	"https://github.com/team/project",
	"https://github.com/team/project.git/",
	"https://someone:secret@GitHub.com:443/team/project/",
	"http://github.com:80/team/project",
	"git@github.com:team/project.git",
	"github.com:team/project",
	"git@github.com:/team/project.git",
	"ssh://git@github.com/team/project.git",
	"ssh://git@github.com:22/Team/project",
	"git://github.com:9418/team/project.git",
])("C14: %s is one repository, however its address is written", (address) => {
	expect(keyOf(address)).toBe("github.com/team/project");
});

test("C14: only GitHub's paths lose their case, and another port or path is another repository", () => {
	expect(keyOf("https://Example.test/Team/Project.git")).toBe("example.test/Team/Project");
	expect(keyOf("ssh://git@example.test:2222/a")).toBe("example.test:2222/a");
	expect(keyOf("git@example.test:a")).toBe("example.test/a");
	expect(keyOf("https://example.test/a.git.git")).toBe("example.test/a.git");
});

test("C14: a folder goes by its whole path, a relative one from the repository", () => {
	expect(keyOf("/srv/project.git")).toBe("/srv/project");
	expect(keyOf("file:///srv/project.git")).toBe("/srv/project");
	expect(keyOf("file:///srv/a%20b.git")).toBe("/srv/a b");
	expect(keyOf("../project/")).toBe("/work/project");
	expect(keyOf("./a:b")).toBe("/work/checkout/a:b");
});

test("C14: the IDs hold a digest, and change with each part they're made of", () => {
	const remote = repositoryIdOf("git@github.com:team/project.git", "/work/checkout/.git");
	expect(remote).toMatch(/^repo_[0-9a-f]{32}$/);
	expect(repositoryIdOf("https://github.com/team/project", "/elsewhere/.git")).toBe(remote);
	const local = repositoryIdOf(undefined, "/work/checkout/.git");
	expect(local).toMatch(/^local_[0-9a-f]{32}$/);
	expect(repositoryIdOf(undefined, "/elsewhere/.git")).not.toBe(local);

	const reviews = [
		reviewIdOf(remote, "refs/remotes/origin/main", "refs/heads/feature"),
		reviewIdOf(local, "refs/remotes/origin/main", "refs/heads/feature"),
		reviewIdOf(remote, "refs/heads/main", "refs/heads/feature"),
		reviewIdOf(remote, "refs/remotes/origin/main", "refs/heads/other"),
	];
	expect(new Set(reviews).size).toBe(4);
	expect(reviews[0]).toMatch(/^rev_[0-9a-f]{32}$/);
});
