import type { SnapshotManifest } from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import { clone, createRepository, useHome } from "@mergemap/git/test-support";
import type { Entry, TestRepository } from "@mergemap/git/test-support";
import { resolveOwnership } from "@mergemap/graph";
import { beforeEach, expect, test } from "vitest";

import { answerTo, draftOf, fileAt, finished, imports } from "./test-support";

beforeEach(() => {
	useHome();
});

type Files = Record<string, string | Entry>;

const system = (id: string, subsystems: Record<string, Array<string>>, name = id) => ({
	id,
	name,
	subsystems: Object.entries(subsystems).map(([key, paths]) => ({ id: key, name: key, paths })),
});

const codespace = (...systems: Array<ReturnType<typeof system>>): string =>
	JSON.stringify({ version: 1, systems });

const text = (name: string) => `${name} one\n${name} two\n${name} three\n`;

const pathOf = (file: SnapshotManifest["files"][number]) => file.newPath ?? file.oldPath ?? "";

const ownersByPath = ({ files }: SnapshotManifest) =>
	Object.fromEntries(files.map((file) => [pathOf(file), file.ownerIds]));

async function snapshotOf(before: Files, after: Files) {
	const repository = createRepository();
	const base = repository.commit(before);
	const head = repository.commit(after, base);
	return finished(await draftOf(repository, base, head));
}

test("C2 a removed file has its base owner, and every other file its head owner", async () => {
	const manifest = await snapshotOf(
		{
			"codespace.json": codespace(system("old", { a: ["src/"] })),
			"src/removed.ts": text("removed"),
			"src/modified.ts": "before\n",
			"src/from.ts": text("moved"),
		},
		{
			"codespace.json": codespace(system("new", { b: ["src/"] })),
			"src/modified.ts": "after\n",
			"src/added.ts": "added\n",
			"src/to.ts": text("moved"),
		},
	);

	expect(ownersByPath(manifest)).toEqual({
		"codespace.json": [],
		"src/removed.ts": ["a"],
		"src/modified.ts": ["b"],
		"src/added.ts": ["b"],
		"src/to.ts": ["b"],
	});
	expect(manifest.subsystems).toEqual([
		{ id: "b", name: "b", systemId: "new" },
		{ id: "a", name: "a", systemId: "old" },
	]);
	expect(manifest.systems.map(({ id }) => id)).toEqual(["new", "old"]);
});

test("C2 the head's name and system win where both revisions define an ID", async () => {
	const manifest = await snapshotOf(
		{
			"codespace.json": codespace(
				system("shared", { a: ["src/"], unused: ["none/"], gone: ["lib/"] }, "Old name"),
			),
			"src/removed.ts": text("removed"),
			"lib/removed.ts": text("other"),
		},
		{ "codespace.json": codespace(system("shared", {}, "New name"), system("next", { a: [] })) },
	);

	expect(ownersByPath(manifest)).toMatchObject({
		"src/removed.ts": ["a"],
		"lib/removed.ts": ["gone"],
	});
	expect(manifest.systems).toEqual([
		{ id: "shared", name: "New name" },
		{ id: "next", name: "next" },
	]);
	expect(manifest.subsystems).toEqual([
		{ id: "a", name: "a", systemId: "next" },
		{ id: "gone", name: "gone", systemId: "shared" },
	]);
});

test("C3 a tree with no codespace.json is grouped by folder and marked as inferred", async () => {
	const written = codespace(system("core", { a: ["src/"] }));
	const manifest = await snapshotOf(
		{ "src/a/x.ts": "before\n", "src/y.ts": "y\n", "docs/unchanged.md": "same\n" },
		{ "src/a/x.ts": "after\n", "z.ts": "z\n", "docs/unchanged.md": "same\n" },
	);

	expect(manifest.ownership).toEqual({
		base: { source: "directories" },
		head: { source: "directories" },
	});
	expect(ownersByPath(manifest)).toEqual({
		"src/a/x.ts": ["inferred-subsystem:src/a"],
		"src/y.ts": ["inferred-subsystem:src"],
		"z.ts": ["inferred-subsystem:"],
	});
	expect(manifest.systems.map(({ name }) => name).sort()).toEqual(["Repository root", "src"]);
	expect(manifest.subsystems.map(({ name }) => name).sort()).toEqual([
		"Repository root",
		"src",
		"src/a",
	]);
	expect((await snapshotOf({ a: "a" }, { a: "b", "codespace.json": written })).ownership).toEqual({
		base: { source: "directories" },
		head: { source: "codespace" },
	});
});

test("C4 a file nobody owns and a file two subsystems claim are both there", async () => {
	const manifest = await snapshotOf(
		{},
		{
			"codespace.json": codespace(
				system("core", { a: ["src/", "codespace.json"], b: ["src/shared"] }),
			),
			"src/one.ts": "one\n",
			"src/shared/two.ts": "two\n",
			"notes.txt": "none\n",
		},
	);

	expect(ownersByPath(manifest)).toMatchObject({
		"src/shared/two.ts": ["a", "b"],
		"notes.txt": [],
	});
	expect(resolveOwnership(manifest).totals).toMatchObject({
		files: 4,
		single: 2,
		several: 1,
		none: 1,
	});
});

const good = codespace(system("core", { a: ["src/"] }));
const unusable: Array<[name: string, files: Files, problem: string]> = [
	[
		"broken JSON",
		{ "codespace.json": '{\n\t"version": 1\n\t"secret"' },
		"isn't valid JSON at line 3, column 2",
	],
	["no JSON at all", { "codespace.json": "secret" }, "isn't valid JSON"],
	[
		"another shape",
		{ "codespace.json": '{ "version": 1, "systems": [{ "id": "a" }] }' },
		"breaks its format: /systems/0 must have required property 'name'",
	],
	[
		"a later version",
		{ "codespace.json": '{ "version": 2 }' },
		"has version 2, and this Mergemap reads version 1",
	],
	[
		"an ID used twice",
		{ "codespace.json": codespace(system("core", { a: [] }), system("core", { b: [] })) },
		'gives two systems the ID "core"',
	],
	[
		"a path with ..",
		{ "codespace.json": codespace(system("core", { a: ["../src"] })) },
		'has the path "../src"',
	],
	[
		"a binary",
		{ "codespace.json": { content: Buffer.from([1, 0, 2]) } },
		"is binary, too large or not in this clone",
	],
	["a link", { "codespace.json": { mode: "120000", content: "a.json" } }, "is a symbolic link"],
	["a submodule", { "codespace.json": { mode: "160000", id: "1".repeat(40) } }, "is a submodule"],
	["a folder", { "codespace.json/inner.json": "{}" }, "is a folder"],
];

const changedPaths = (repository: TestRepository, base: string, head: string) =>
	repository.git("diff-tree", "-r", "--name-only", "--no-renames", base, head).split("\n").sort();

test.each(unusable)("C5 %s: the result names it, and every file is there", async (_, bad, why) => {
	for (const revision of ["base", "head"] as const) {
		const files = { "src/a.ts": "before\n", "src/removed.ts": text("removed") };
		const changed = { "src/a.ts": "after\n", "notes.txt": "added\n" };
		const [before, after] =
			revision === "base" ? [bad, { "codespace.json": good }] : [{ "codespace.json": good }, bad];
		const repository = createRepository();
		const base = repository.commit({ ...files, ...before });
		const head = repository.commit({ ...changed, ...after }, base);
		const manifest = await finished(await draftOf(repository, base, head));
		const other = revision === "base" ? "head" : "base";

		expect(manifest.ownership?.[revision].source).toBe("directories");
		expect(manifest.ownership?.[revision].problem).toContain(
			`The codespace.json of the ${revision} revision ${why}`,
		);
		expect(manifest.ownership?.[revision].problem).not.toContain("secret");
		expect(manifest.ownership?.[other]).toEqual({ source: "codespace" });
		expect(manifest.files.map(pathOf).sort()).toEqual(changedPaths(repository, base, head));
		expect(ownersByPath(manifest)).toMatchObject(
			revision === "base"
				? { "src/removed.ts": ["inferred-subsystem:src"], "src/a.ts": ["a"] }
				: { "src/removed.ts": ["a"], "src/a.ts": ["inferred-subsystem:src"] },
		);
	}
});

test("C5 a codespace.json a partial clone lacks is named, and every file is there", async () => {
	const source = createRepository();
	source.git("config", "uploadpack.allowFilter", "true");
	const base = source.commit({ "src/a.ts": "before\n" });
	const head = source.commit({ "src/a.ts": "after\n", "codespace.json": good }, base);
	source.git("update-ref", "refs/heads/main", head);
	const partial = clone(source, "--bare", "--filter=blob:none");
	const manifest = await finished(await draftOf(partial, base, head));

	expect(manifest.ownership?.head.problem).toBe(
		"The codespace.json of the head revision is binary, too large or not in this clone.",
	);
	expect(manifest.files.map(({ patch }) => patch)).toEqual(["inaccessible", "inaccessible"]);
});

test("an unchanged file's owner is in the snapshot's lists too", async () => {
	const repository = createRepository();
	const base = repository.commit({ "src/a.ts": "import b\n", "lib/b.ts": "b\n" });
	const head = repository.commit({ "src/a.ts": "import b\n\n", "lib/b.ts": "b\n" }, base);
	const draft = await draftOf(repository, base, head);
	const edge = imports(fileAt(draft, "new", "src/a.ts"), fileAt(draft, "new", "lib/b.ts"), [
		[0, 8],
	]);
	const manifest = await finished(draft, answerTo(draft, edge));

	expect(manifest.unchangedFiles.map(({ ownerIds }) => ownerIds)).toEqual([
		["inferred-subsystem:lib"],
	]);
	resolveOwnership({ ...manifest, files: [...manifest.files, ...manifest.unchangedFiles] });
});

/** Many files with one content. */
const manyFiles = (content: string) =>
	Object.fromEntries(Array.from({ length: 339 }, (_, index) => [`src/${index}.ts`, content]));

test("C16 each revision's codespace.json is read once, for 340 changed files", async () => {
	const repository = createRepository();
	const before = codespace(system("core", { a: ["src/"] }));
	const after = codespace(system("core", { b: ["src/"] }));
	const base = repository.commit({ ...manyFiles("before\n"), "codespace.json": before });
	const head = repository.commit({ ...manyFiles("after\n"), "codespace.json": after }, base);
	const opened = await openRepository(repository.folder);
	const asked: Array<string> = [];
	const draft = await draftOf(repository, base, head, {
		...opened,
		text: () => expect.unreachable(),
		blobAt: () => expect.unreachable(),
		texts: (blobs, receive) => {
			asked.push(...blobs);
			return opened.texts(blobs, receive);
		},
	});
	const codespaces = [repository.blob(before), repository.blob(after)].sort();
	expect(asked.splice(0).sort()).toEqual(codespaces);

	// The file changed too, so its own patch needs both texts. Nothing else reads them again.
	const manifest = await finished(draft);
	expect(manifest.files).toHaveLength(340);
	expect(asked.filter((blob) => codespaces.includes(blob)).sort()).toEqual(codespaces);
});
