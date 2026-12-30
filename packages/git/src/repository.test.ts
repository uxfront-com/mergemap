import { createHash } from "node:crypto";
import { chmodSync, readdirSync, readFileSync, statSync, truncateSync } from "node:fs";
import { join } from "node:path";

import { validate } from "@mergemap/contracts";
import { compareRevisions, patchDigest } from "@mergemap/review";
import type { ChangedPath, ChangeProvider, SourceProvider } from "@mergemap/review";
import { beforeEach, expect, test, vi } from "vitest";

import { BLOB_SIZE_LIMIT } from "./blobs";
import { openRepository } from "./repository";
import {
	changesIn,
	clone,
	comparisonOf,
	createRepository,
	everyKindOfChange,
	lines,
	summary,
	useHome,
	write,
} from "./test-support";
import type { TestRepository } from "./test-support";

beforeEach(() => {
	useHome();
});

/** What `git diff-tree -r` prints, as `[old mode, new mode, old ID, new ID, path]`. */
const rawLines = (repository: TestRepository, base: string, head: string) =>
	repository
		.git("diff-tree", "-r", "--no-renames", "--no-abbrev", "--ignore-submodules=none", base, head)
		.split("\n")
		.map((line) =>
			line
				.slice(1)
				.replace(/ [A-Z]\t/, " ")
				.split(" "),
		)
		.sort();

/** Changes in the shape of `rawLines`, with each rename as the two entries it joined. */
function asRawLines(changes: Array<ChangedPath>, idLength: number) {
	const none = "0".repeat(idLength);
	return changes
		.flatMap(({ status, oldMode, newMode, oldBlob, newBlob, oldPath, newPath }) => {
			const old = [oldMode ?? "000000", oldBlob ?? none] as const;
			const new_ = [newMode ?? "000000", newBlob ?? none] as const;
			return status === "renamed"
				? [
						[old[0], "000000", old[1], none, oldPath],
						["000000", new_[0], none, new_[1], newPath],
					]
				: [[old[0], new_[0], old[1], new_[1], newPath ?? oldPath]];
		})
		.sort();
}

const everyChange = [
	"added added.txt",
	"added empty.txt",
	"modified becomes-link",
	"modified image.bin",
	"modified link",
	"modified mode.sh",
	"modified modified.txt",
	"modified module",
	"removed removed.txt",
	"renamed edited/from.txt > edited/to.txt",
	"renamed moved/from.txt > moved/to.txt",
];

test.each([
	["sha1", 40],
	["sha256", 64],
])("lists what Git lists, in a %s repository", async (format, idLength) => {
	const { repository, base, head } = everyKindOfChange(`--object-format=${format}`);
	const changes = await changesIn(repository.folder, base, head);

	expect(base).toHaveLength(idLength);
	expect(asRawLines(changes, idLength)).toEqual(rawLines(repository, base, head));
	expect(summary(changes)).toEqual(everyChange);
	expect(await changesIn(repository.folder, head, head)).toEqual([]);
});

test("lists what hidden settings hide", async () => {
	const { repository, base, head } = everyKindOfChange();
	const before = await changesIn(repository.folder, base, head);
	write(repository.folder, "inside/file", "");
	write(repository.folder, ".gitmodules", '[submodule "module"]\n\tpath = module\n\turl = ./m\n');
	for (const [key, value] of [
		["submodule.module.ignore", "all"],
		["diff.ignoreSubmodules", "all"],
		["diff.relative", "true"],
		["diff.renameLimit", "1"],
		["diff.renames", "false"],
		["core.quotePath", "false"],
	] as const) {
		repository.git("config", key, value);
	}

	expect(repository.git("diff-tree", "-r", base, head)).not.toContain("module");
	expect(await changesIn(join(repository.folder, "inside"), base, head)).toEqual(before);
});

/** The stand-in for file identity: a file's ID is its revision and path. */
const identify = async (revision: string, path: string) => ({
	fileId: `${revision}:${path}`,
	ownerIds: [],
});

test("serves the review inventory through the interfaces of the review package", async () => {
	const { repository, base, head } = everyKindOfChange();
	const { changes, text } = await openRepository(repository.folder);
	const provider: ChangeProvider & SourceProvider = { changes, identify, text };
	const { files } = await compareRevisions(comparisonOf(base, head), provider);

	expect(summary(files)).toEqual(everyChange);
	for (const file of files) {
		expect(validate("file-change", file)).toEqual({ ok: true, value: file });
	}
});

test("keeps every path exactly as Git stores it", async () => {
	const repository = createRepository();
	const paths = [
		"with space",
		'with "quote"',
		"with\ttab",
		"with\nnewline",
		String.raw`back\slash`,
		"composed-\u00E9",
		"decomposed-e\u0301",
		"\uFEFFmark",
		"\u{1F600}/日本",
		":(top)magic",
	];
	const base = repository.commit({});
	const head = repository.commit(Object.fromEntries(paths.map((path) => [path, path])), base);
	const changes = await changesIn(repository.folder, base, head);

	expect(changes.map((change) => change.newPath).sort()).toEqual([...paths].sort());
	const opened = await openRepository(repository.folder);
	for (const path of paths) {
		expect(await opened.blobAt(head, path)).toBe(repository.blob(path));
	}
});

test("keeps every path: one that isn't valid UTF-8 is an error that names it", async () => {
	const repository = createRepository();
	const blob = repository.blob("text\n");
	const base = repository.commit({});
	const entry = Buffer.concat([
		Buffer.from(`100644 ${blob}\tcaf`),
		Buffer.from([0xe9, 0x07]),
		Buffer.from(".txt\0"),
	]);
	const head = repository.commitIndex(entry, base);

	await expect(changesIn(repository.folder, base, head)).rejects.toMatchObject({
		code: "unsupported-path",
		message: expect.stringContaining(String.raw`"caf\xe9\x07.txt"`),
	});
});

/** The patch state and coverage of each path. */
const states = (changes: Array<ChangedPath>) =>
	Object.fromEntries(
		changes.map(({ newPath, oldPath, patch, coverage }) => [
			newPath ?? oldPath,
			`${patch}, ${coverage}`,
		]),
	);

test("states what is not all there: a binary file and a submodule", async () => {
	const repository = createRepository();
	const base = repository.commit({
		"text.txt": "a\n",
		"was-binary": { content: Buffer.from([0]) },
	});
	const head = repository.commit(
		{
			"text.txt": "b\n",
			"was-binary": "text\n",
			"nul.bin": { content: Buffer.from("a\0b") },
			"latin1.txt": { content: Buffer.from([0x63, 0xe9]) },
			module: { mode: "160000", id: "1".repeat(40) },
			// The ID of a blob that is here, which still names a commit somewhere else.
			"odd-module": { mode: "160000", id: repository.blob("b\n") },
		},
		base,
	);

	expect(states(await changesIn(repository.folder, base, head))).toEqual({
		"text.txt": "complete, complete",
		"was-binary": "binary, partial",
		"nul.bin": "binary, partial",
		"latin1.txt": "binary, partial",
		module: "inaccessible, partial",
		"odd-module": "inaccessible, partial",
	});
});

/** A clone with no blobs, of a repository with a changed file, a moved one and an edited move. */
function partialClone() {
	const source = createRepository();
	source.git("config", "uploadpack.allowFilter", "true");
	const base = source.commit({
		"a.txt": "a\n",
		"old.txt": lines("moved", 5),
		"from.txt": lines("edited", 5),
		"empty-old": "",
	});
	const head = source.commit(
		{
			"a.txt": "b\n",
			"new.txt": lines("moved", 5),
			"to.txt": `${lines("edited", 5)}more\n`,
			"empty-new": "",
		},
		base,
	);
	source.git("update-ref", "refs/heads/main", head);
	return { source, base, head, partial: clone(source, "--no-checkout", "--filter=blob:none") };
}

test("states what is not all there: a blob missing from a partial clone", async () => {
	const { source, base, head, partial } = partialClone();
	const changes = await changesIn(partial.folder, base, head);

	// Every path is listed. Only a rename with the same content is certain without the text.
	expect(summary(changes)).toEqual([
		"added empty-new",
		"added to.txt",
		"modified a.txt",
		"removed empty-old",
		"removed from.txt",
		"renamed old.txt > new.txt",
	]);
	expect(states(changes)).toMatchObject({
		"a.txt": "inaccessible, partial",
		"new.txt": "inaccessible, partial",
		"to.txt": "inaccessible, partial",
	});
	const text = await (await openRepository(partial.folder)).text(source.blob("a\n"));
	expect(text).toBeUndefined();
});

/** Two commits with a rename that only turns CRLF into LF, which attributes can hide from Git. */
function lineEndingRename() {
	const repository = createRepository();
	const base = repository.commit({ "crlf.txt": "one\r\ntwo\r\n", "a.txt": "a\n" });
	const head = repository.commit({ "lf.txt": "one\ntwo\n", "a.txt": "b\n" }, base);
	repository.git("update-ref", "refs/heads/main", head);
	return { repository, base, head };
}

test("gives one patch digest for one change, whatever the user's Git configuration", async () => {
	const { repository, base, head } = lineEndingRename();
	const first = await changesIn(repository.folder, base, head);

	expect(summary(first)).toEqual(["modified a.txt", "renamed crlf.txt > lf.txt"]);
	for (const change of first) {
		expect(change.patchDigest).toBe(await patchDigest(change));
	}
	expect(await changesIn(repository.folder, base, head)).toEqual(first);
	const home = useHome("[core]\n\tattributesFile = ~/attributes\n[diff]\n\talgorithm = patience\n");
	write(home, "attributes", "* -diff\n");
	expect(repository.git("diff-tree", "-r", "-M", base, head)).not.toContain(" R");
	expect(await changesIn(repository.folder, base, head)).toEqual(first);
});

test("gives one patch digest that a changed line, mode or path makes new", async () => {
	const repository = createRepository();
	const base = repository.commit({ "a.txt": "a\n" });
	const digestOf = async (path: string, content: string, mode: string) => {
		const head = repository.commit({ "a.txt": "a\n", [path]: { content, mode } }, base);
		const [change] = await changesIn(repository.folder, base, head);
		return change?.patchDigest;
	};
	const digests = [
		await digestOf("b.txt", "b\n", "100644"),
		await digestOf("b.txt", "c\n", "100644"),
		await digestOf("b.txt", "b\n", "100755"),
		await digestOf("c.txt", "b\n", "100644"),
	];

	expect(new Set(digests).size).toBe(4);
	expect(await digestOf("b.txt", "b\n", "100644")).toBe(digests[0]);
});

test("ignores uncommitted work", async () => {
	const { repository, base, head } = lineEndingRename();
	repository.git("reset", "--hard", "--quiet");
	const before = await changesIn(repository.folder, base, head);
	write(repository.folder, "a.txt", "edited\n");
	write(repository.folder, "staged.txt", "staged\n");
	repository.git("add", "staged.txt");
	write(repository.folder, "untracked.txt", "untracked\n");
	write(repository.folder, ".gitattributes", "* -diff\n");
	write(repository.folder, ".git/info/attributes", "* -diff\n");

	expect(repository.git("diff-tree", "-r", "-M", base, head)).not.toContain(" R");
	expect(await changesIn(repository.folder, base, head)).toEqual(before);
	expect(summary(before)).toEqual(["modified a.txt", "renamed crlf.txt > lf.txt"]);
});

test("reads exact text, and nothing that isn't text", async () => {
	const repository = createRepository();
	const texts = ["\uFEFFmark\n", "a\r\nb\r\n", "no final newline", "", "\u{1F600}\n"];
	const { text } = await openRepository(repository.folder);

	for (const content of texts) {
		expect(await text(repository.blob(content))).toBe(content);
	}
	const absent = [
		repository.blob("a\0b"),
		repository.blob(Buffer.from([0xe9])),
		repository.commit({}),
		"1".repeat(40),
		"HEAD",
		"",
		`${repository.blob("a\n")}\n`,
	];
	for (const id of absent) {
		expect(await text(id)).toBeUndefined();
	}
});

test("reads exact text at the path it was given, and at no other", async () => {
	const repository = createRepository();
	const paths = [":foo", ":(x)foo", "*", "-x", "cafe\u0301", "folder/file", "\uFFFD"];
	const head = repository.commit({
		...Object.fromEntries(paths.map((path) => [path, `at ${path}\n`])),
		link: { mode: "120000", content: "folder/file" },
	});
	const { blobAt, text } = await openRepository(repository.folder);

	for (const path of paths) {
		expect(await text((await blobAt(head, path)) ?? "")).toBe(`at ${path}\n`);
	}
	const inside = join(repository.folder, "folder/file");
	for (const path of [
		"",
		"folder",
		"folder/",
		"folder//file",
		"./folder/file",
		"folder/../folder/file",
		"../x",
		inside,
		"absent",
		"caf\u00E9",
		"f*",
		"a\0b",
		"link",
		// Half a surrogate pair, which is written as U+FFFD when it's passed on.
		"\uD800",
	]) {
		expect(await blobAt(head, path)).toBeUndefined();
	}
	write(repository.folder, "folder/other", "");
	const fromInside = await openRepository(join(repository.folder, "folder"));
	expect(await fromInside.blobAt(head, "folder/file")).toBe(await blobAt(head, "folder/file"));
	expect(await fromInside.blobAt(head, "file")).toBeUndefined();
	await expect(blobAt("main", "folder/file")).rejects.toMatchObject({ code: "unknown-revision" });
});

/** Every file under a folder, with a hash of its content. */
const fingerprint = (folder: string) =>
	Object.fromEntries(
		readdirSync(folder, { recursive: true, withFileTypes: true }).flatMap((entry) => {
			const path = join(entry.parentPath, entry.name);
			return entry.isFile()
				? [[path, createHash("sha256").update(readFileSync(path)).digest("hex")]]
				: [];
		}),
	);

async function callEverything(folder: string, base: string, head: string): Promise<void> {
	const repository = await openRepository(folder);
	await repository.resolve("HEAD");
	await repository.compare({ target: base, head });
	await repository.compare({ target: base, head, base: { revision: base, method: "provider" } });
	const changes = await repository.changes(comparisonOf(base, head));
	for (const { newBlob, newPath } of changes) {
		await repository.text(newBlob ?? "");
		await repository.blobAt(head, newPath ?? "");
	}
}

test("leaves the checkout as it was, a partial clone too", async () => {
	const { source, base, head, partial } = partialClone();
	const checkout = clone(source);
	write(checkout.folder, "a.txt", "edited\n");
	// An index older than its files is one that Git would like to refresh.
	write(checkout.folder, "new.txt", lines("moved", 5));

	for (const { folder } of [checkout, partial]) {
		const before = fingerprint(folder);
		await callEverything(folder, base, head);
		expect(fingerprint(folder)).toEqual(before);
	}
	expect(partial.git("rev-list", "--objects", "--all", "--missing=print")).toContain("?");
});

test("leaves oversized blobs alone", async () => {
	const repository = createRepository();
	const content = Buffer.alloc(BLOB_SIZE_LIMIT + 1, "a");
	const oldBlob = repository.blob(content);
	content[0] = 0x62;
	const newBlob = repository.blob(content);
	const base = repository.commit({ "old.txt": { id: oldBlob }, "a.txt": "a\n" });
	const head = repository.commit({ "new.txt": { id: newBlob }, "a.txt": "b\n" }, base);
	// Half an object still gives its size, and fails when its content is read.
	for (const id of [oldBlob, newBlob]) {
		const path = join(repository.folder, ".git/objects", id.slice(0, 2), id.slice(2));
		chmodSync(path, 0o644);
		truncateSync(path, Math.floor(statSync(path).size / 2));
		expect(() => repository.git("cat-file", "blob", id)).toThrow();
	}

	const changes = await changesIn(repository.folder, base, head);
	expect(summary(changes)).toEqual(["added new.txt", "modified a.txt", "removed old.txt"]);
	expect(states(changes)).toEqual({
		"a.txt": "complete, complete",
		"new.txt": "truncated, partial",
		"old.txt": "truncated, partial",
	});
	const { text } = await openRepository(repository.folder);
	expect(await text(oldBlob)).toBeUndefined();
	expect(await text(newBlob)).toBeUndefined();
});

test("says what Git printed when it fails", async () => {
	const repository = createRepository();
	const head = repository.commit({ "a.txt": "a\n" });

	await expect(changesIn(repository.folder, "1".repeat(40), head)).rejects.toMatchObject({
		code: "failed",
		message: expect.stringMatching(/^git diff-tree failed: \S/),
	});
	vi.stubEnv("PATH", "");
	await expect(openRepository(repository.folder)).rejects.toMatchObject({ code: "git-missing" });
});
