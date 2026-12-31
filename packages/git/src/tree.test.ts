import { beforeEach, expect, test } from "vitest";

import { openRepository } from "./repository";
import { clone, createRepository, everyKindOfChange, useHome } from "./test-support";
import type { TestRepository } from "./test-support";

beforeEach(() => {
	useHome();
});

/** What `git ls-tree` prints for a commit, in the shape of `filesAt`. */
const treeOf = (repository: TestRepository, commit: string) =>
	repository
		.git("ls-tree", "-r", "-l", "-z", commit)
		.split("\0")
		.filter(Boolean)
		.map((entry) => {
			const [header = "", path] = entry.split("\t");
			const [mode, , blob, size] = header.split(/ +/);
			return { path, mode, blob, size: size === "-" ? 0 : Number(size) };
		});

test.each(["sha1", "sha256"])("lists every file Git lists, in a %s repository", async (format) => {
	const { repository, base, head } = everyKindOfChange(`--object-format=${format}`);
	const opened = await openRepository(repository.folder);

	for (const commit of [base, head]) {
		const files = await opened.filesAt(commit);
		expect(files).toEqual(treeOf(repository, commit));
		expect(files.map((file) => file.mode)).toEqual(expect.arrayContaining(["120000", "160000"]));
		expect(files.find(({ path }) => path === "same.txt")?.size).toBe(5);
	}
});

test("lists the whole tree from a folder inside it, and nothing for an empty one", async () => {
	const repository = createRepository();
	const paths = ["a.txt", "deep/er/b.txt", "with\nnewline", "tab\there", "日本/é.txt"];
	const commit = repository.commit(Object.fromEntries(paths.map((path) => [path, path])));
	const empty = repository.commit({});
	repository.git("checkout", "--quiet", commit);
	const inside = await openRepository(`${repository.folder}/deep`);

	expect((await inside.filesAt(commit)).map((file) => file.path).sort()).toEqual(paths.sort());
	expect(await inside.filesAt(empty)).toEqual([]);
	await expect(inside.filesAt("HEAD")).rejects.toMatchObject({ code: "unknown-revision" });
});

test("leaves out a path that isn't valid UTF-8, and keeps the ones around it", async () => {
	const repository = createRepository();
	const blob = repository.blob("text\n");
	const entry = (path: Buffer) =>
		Buffer.concat([Buffer.from(`100644 ${blob}\t`), path, Buffer.from([0])]);
	const paths = [Buffer.from("a.txt"), Buffer.from([0x62, 0xff]), Buffer.from("c.txt")];
	const commit = repository.commitIndex(Buffer.concat(paths.map(entry)));
	const opened = await openRepository(repository.folder);

	expect((await opened.filesAt(commit)).map((file) => file.path)).toEqual(["a.txt", "c.txt"]);
});

test("reads many texts, each once, and says which blobs have none", async () => {
	const repository = createRepository();
	const [first, second] = [repository.blob("first\n"), repository.blob("\uFEFFsecond é\r\n")];
	const binary = repository.blob(Buffer.from([1, 0, 2]));
	const tree = repository.git("rev-parse", `${repository.commit({ "a.txt": "a" })}^{tree}`);
	const missing = "1".repeat(40);
	const opened = await openRepository(repository.folder);
	const found: Array<[string, string | undefined]> = [];
	await opened.texts([first, binary, first, missing, "HEAD", tree, second, "HEAD"], (blob, text) =>
		found.push([blob, text]),
	);

	expect(found).toHaveLength(6);
	expect(new Map(found)).toEqual(
		new Map([
			[first, "first\n"],
			[second, "\uFEFFsecond é\r\n"],
			[binary, undefined],
			[missing, undefined],
			[tree, undefined],
			["HEAD", undefined],
		]),
	);
	await opened.texts([], () => expect.unreachable());
});

test("reads what a partial clone has, and says a blob it lacks has no text", async () => {
	const source = createRepository();
	source.git("config", "uploadpack.allowFilter", "true");
	source.git("update-ref", "refs/heads/main", source.commit({ "a.txt": "a\n", "b.txt": "b\n" }));
	const partial = clone(source, "--bare", "--filter=blob:none");
	const opened = await openRepository(partial.folder);
	const files = await opened.filesAt(await opened.resolve("main"));
	const kept = partial.blob("a\n");
	const texts = new Map<string, string | undefined>();
	await opened.texts(
		files.map((file) => file.blob),
		(blob, text) => texts.set(blob, text),
	);

	expect(files.map((file) => file.path)).toEqual(["a.txt", "b.txt"]);
	expect(files.map((file) => file.size)).toEqual([0, 0]);
	expect([...texts.values()]).toEqual(expect.arrayContaining(["a\n", undefined]));
	expect(texts.get(kept)).toBe("a\n");
});
