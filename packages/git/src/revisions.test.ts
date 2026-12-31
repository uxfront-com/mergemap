import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { schemas } from "@mergemap/contracts";
import { beforeEach, expect, test } from "vitest";

import { openRepository } from "./repository";
import { objectIdPattern } from "./revisions";
import { clone, comparisonOf, createRepository, temporaryFolder, useHome } from "./test-support";
import type { TestRepository } from "./test-support";

beforeEach(() => {
	useHome();
});

/** Commits a file named after the commit, so every commit differs. */
const commit = (repository: TestRepository, name: string, ...parents: Array<string>) =>
	repository.commit({ [`${name}.txt`]: `${name}\n` }, ...parents);

test("the object ID pattern is the contract's", () => {
	const patterns = schemas.flatMap((schema) =>
		"$defs" in schema && "ObjectId" in schema.$defs ? [schema.$defs.ObjectId.pattern] : [],
	);

	expect(patterns).toEqual([objectIdPattern.source]);
});

test("resolves revisions to the commit IDs Git prints, and names an unknown one", async () => {
	const repository = createRepository();
	const root = commit(repository, "root");
	const head = commit(repository, "head", root);
	repository.git("update-ref", "refs/heads/feature", head);
	repository.git("update-ref", "refs/remotes/origin/main", root);
	repository.git("tag", "light", head);
	repository.git("tag", "-a", "annotated", "-m", "a tag", head);
	const opened = await openRepository(repository.folder);

	for (const revision of ["feature", "light", "annotated", "origin/main", "feature~1", head]) {
		expect(await opened.resolve(revision)).toBe(
			repository.git("rev-parse", `${revision}^{commit}`),
		);
	}
	const blob = repository.blob("root\n");
	for (const revision of [
		"no-such-branch",
		"",
		"^feature",
		"light..feature",
		"a\0b",
		"a\nb",
		blob,
	]) {
		await expect(opened.resolve(revision)).rejects.toMatchObject({
			name: "GitError",
			code: "unknown-revision",
			message: expect.stringContaining(JSON.stringify(revision)),
		});
	}
});

test("never reads an option in a revision or a path", async () => {
	const repository = createRepository();
	const head = repository.commit({ "-x": "a file\n" });
	const output = join(temporaryFolder(), "written");
	const opened = await openRepository(repository.folder);
	const unknown = { code: "unknown-revision" };
	const option = `--output=${output}`;

	await expect(opened.resolve(option)).rejects.toMatchObject(unknown);
	await expect(opened.compare({ target: option, head })).rejects.toMatchObject(unknown);
	await expect(opened.compare({ target: head, head: option })).rejects.toMatchObject(unknown);
	await expect(
		opened.compare({ target: head, head, base: { revision: option, method: "explicit" } }),
	).rejects.toMatchObject(unknown);
	await expect(opened.changes(comparisonOf(option, head))).rejects.toMatchObject(unknown);
	await expect(opened.changes(comparisonOf(head, option))).rejects.toMatchObject(unknown);
	await expect(opened.blobAt(option, "-x")).rejects.toMatchObject(unknown);
	expect(await opened.blobAt(head, option)).toBeUndefined();
	expect(await opened.blobAt(head, "-x")).toBe(repository.blob("a file\n"));
	expect(await opened.text(option)).toBeUndefined();
	expect(existsSync(output)).toBe(false);
});

test("pins the merge base of a target and a head that have diverged", async () => {
	const repository = createRepository();
	const base = commit(repository, "base", commit(repository, "root"));
	repository.git("update-ref", "refs/heads/main", commit(repository, "target", base));
	repository.git("update-ref", "refs/heads/feature", commit(repository, "head", base));
	const opened = await openRepository(repository.folder);

	expect(repository.git("merge-base", "main", "feature")).toBe(base);
	expect(await opened.compare({ target: "main", head: "feature" })).toEqual({
		status: "pinned",
		revisions: {
			targetTip: repository.git("rev-parse", "main"),
			base,
			head: repository.git("rev-parse", "feature"),
			method: "merge-base",
		},
	});
});

test.each(["explicit", "provider"] as const)(
	"keeps an exact base unchanged, chosen as %s",
	async (method) => {
		const repository = createRepository();
		const root = commit(repository, "root");
		const mergeBase = commit(repository, "base", root);
		const target = commit(repository, "target", mergeBase);
		const head = commit(repository, "head", mergeBase);
		const opened = await openRepository(repository.folder);

		expect(
			await opened.compare({ target, head, base: { revision: `${mergeBase}~1`, method } }),
		).toEqual({ status: "pinned", revisions: { targetTip: target, base: root, head, method } });
		await expect(
			opened.compare({ target, head, base: { revision: "absent", method } }),
		).rejects.toMatchObject({ code: "unknown-revision" });
	},
);

test("never guesses a base when there are several, or none", async () => {
	const repository = createRepository();
	const root = commit(repository, "root");
	const left = commit(repository, "left", root);
	const right = commit(repository, "right", root);
	const target = commit(repository, "target", left, right);
	const head = commit(repository, "head", right, left);
	const opened = await openRepository(repository.folder);

	expect(await opened.compare({ target, head })).toEqual({
		status: "ambiguous",
		targetTip: target,
		head,
		candidates: expect.toSatisfy(
			(ids: Array<string>) => [...ids].sort().join() === [left, right].sort().join(),
		),
	});
	const chosen = { revision: left, method: "explicit" } as const;
	expect(await opened.compare({ target, head, base: chosen })).toMatchObject({
		revisions: { base: left },
	});
	await expect(
		opened.compare({ target, head: commit(repository, "unrelated") }),
	).rejects.toMatchObject({ code: "no-common-history" });
});

test("never guesses a base in a shallow clone whose history stops before it", async () => {
	const repository = createRepository();
	const root = commit(repository, "root");
	repository.git("update-ref", "refs/heads/main", commit(repository, "target", root));
	repository.git("update-ref", "refs/heads/feature", commit(repository, "head", root));
	const shallow = clone(repository, "--bare", "--depth=1", "--no-single-branch");
	const opened = await openRepository(shallow.folder);

	await expect(opened.compare({ target: "main", head: "feature" })).rejects.toMatchObject({
		code: "shallow-history",
		message: expect.stringContaining("shallow clone"),
	});
	// An exact base needs no history.
	const base = { revision: "main", method: "explicit" } as const;
	expect(await opened.compare({ target: "main", head: "feature", base })).toMatchObject({
		status: "pinned",
	});
});

test("refuses a cut history that gives an older merge base", async () => {
	const repository = createRepository();
	const older = commit(repository, "older");
	const newer = commit(repository, "newer", older);
	// The newer base is behind four commits on each side, and the older one behind a short merge.
	const behind = (side: string) =>
		[1, 2, 3, 4].reduce((parent, step) => commit(repository, `${side}-${step}`, parent), newer);
	const target = commit(repository, "target", behind("target"), older);
	const head = commit(repository, "head", behind("head"), older);
	repository.git("update-ref", "refs/heads/target", target);
	repository.git("update-ref", "refs/heads/head", head);
	const shallow = clone(repository, "--bare", "--depth=3", "--no-single-branch");

	expect(shallow.git("merge-base", "--all", "target", "head")).toBe(older);
	await expect(
		(await openRepository(shallow.folder)).compare({ target: "target", head: "head" }),
	).rejects.toMatchObject({ code: "shallow-history" });
	expect(await (await openRepository(repository.folder)).compare({ target, head })).toMatchObject({
		revisions: { base: newer },
	});
});

test("refuses a cut history that adds an older merge base beside the right one", async () => {
	const repository = createRepository();
	const first = commit(repository, "first");
	const base = Array.from({ length: 10 }, (_, index) => `main-${index}`).reduce(
		(parent, name) => commit(repository, name, parent),
		first,
	);
	// Both branches start at the first commit. One is merged into the target, and the other, the
	// head, has merged the target into itself.
	const target = commit(repository, "target", base, commit(repository, "other", first));
	const head = commit(repository, "head", commit(repository, "feature", first), base);
	repository.git("update-ref", "refs/heads/target", target);
	repository.git("update-ref", "refs/heads/head", head);
	const request = { target: "target", head: "head" };

	for (const depth of [3, 4, 11]) {
		const shallow = clone(repository, "--bare", `--depth=${depth}`, "--no-single-branch");
		expect(shallow.git("merge-base", "--all", "target", "head").split("\n").sort()).toEqual(
			[base, first].sort(),
		);
		await expect((await openRepository(shallow.folder)).compare(request)).rejects.toMatchObject({
			code: "shallow-history",
		});
	}
	const deepEnough = clone(repository, "--bare", "--depth=12", "--no-single-branch");
	for (const { folder } of [deepEnough, repository]) {
		expect(await (await openRepository(folder)).compare(request)).toMatchObject({
			status: "pinned",
			revisions: { base },
		});
	}
});

test("never guesses a base in a shallow clone that holds every candidate for certain", async () => {
	const repository = createRepository();
	const root = commit(repository, "root", commit(repository, "older"));
	const left = commit(repository, "left", root);
	const right = commit(repository, "right", root);
	repository.git("update-ref", "refs/heads/target", commit(repository, "target", left, right));
	repository.git("update-ref", "refs/heads/head", commit(repository, "head", right, left));
	const shallow = clone(repository, "--bare", "--depth=3", "--no-single-branch");
	const request = { target: "target", head: "head" };

	expect(shallow.git("rev-parse", "--is-shallow-repository")).toBe("true");
	// The cut is behind both candidates, so it hides nothing between them.
	expect(await (await openRepository(shallow.folder)).compare(request)).toEqual(
		await (await openRepository(repository.folder)).compare(request),
	);
	expect(await (await openRepository(shallow.folder)).compare(request)).toMatchObject({
		status: "ambiguous",
	});
});

test("pins the merge base of a shallow clone that holds all the history it needs", async () => {
	const repository = createRepository();
	const base = commit(repository, "base", commit(repository, "root"));
	repository.git("update-ref", "refs/heads/target", commit(repository, "target", base));
	repository.git("update-ref", "refs/heads/head", commit(repository, "head", base));
	const shallow = clone(repository, "--depth=2", "--no-single-branch", "--branch=head");

	expect(shallow.git("rev-parse", "--is-shallow-repository")).toBe("true");
	expect(
		await (await openRepository(shallow.folder)).compare({ target: "origin/target", head: "head" }),
	).toMatchObject({ status: "pinned", revisions: { base } });
});

test("a commit's time is its committer's, in UTC", async () => {
	const repository = createRepository();
	const tree = repository.git("rev-parse", `${commit(repository, "root")}^{tree}`);
	const opened = await openRepository(repository.folder);
	const timeOf = (committed: string) => {
		const text = `tree ${tree}\nauthor A <a@example.com> 1 +0000\ncommitter B <b@example.com> ${committed}\n\ncommitter C <c@example.com> 5 +0000\n`;
		const file = join(repository.folder, "commit-object");
		writeFileSync(file, text);
		const id = repository.git("hash-object", "-t", "commit", "-w", "--literally", file);
		return opened.committedAt(id);
	};

	expect(await timeOf("1767603600 +0530")).toBe("2026-01-05T09:00:00.000Z");
	expect(await timeOf("1767603600 -0800")).toBe("2026-01-05T09:00:00.000Z");
	// Git takes both of these, and RFC 3339 can write neither.
	expect(await timeOf("-5 +0000")).toBe("1970-01-01T00:00:00.000Z");
	expect(await timeOf("99999999999999 +0000")).toBe("9999-12-31T23:59:59.000Z");
	expect(await timeOf("never")).toBe("1970-01-01T00:00:00.000Z");
	await expect(opened.committedAt("--help")).rejects.toThrow();
	repository.git("update-ref", "refs/heads/named", commit(repository, "named"));
	await expect(opened.committedAt("named")).rejects.toThrow();
	await expect(opened.committedAt("f".repeat(40))).rejects.toThrow();
});
