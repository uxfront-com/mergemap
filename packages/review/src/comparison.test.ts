import { validate } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { compareRevisions, ReviewInputError } from "./comparison";
import type { ChangedPath } from "./ports";
import { changeProvider, comparison, digestOf, objectId } from "./test-support";

const modified = (path: string, fields: Partial<ChangedPath> = {}): ChangedPath => ({
	oldPath: path,
	newPath: path,
	oldBlob: objectId("1"),
	newBlob: objectId("2"),
	oldMode: "100644",
	newMode: "100644",
	status: "modified",
	patch: "complete",
	patchDigest: digestOf("3"),
	coverage: "complete",
	...fields,
});
const noOldSide = { oldPath: null, oldBlob: null, oldMode: null };
const noNewSide = { newPath: null, newBlob: null, newMode: null };

// One entry of each kind a comparison has to keep.
const entries = [
	modified("src/added.ts", { ...noOldSide, status: "added" }),
	modified("src/removed.ts", { ...noNewSide, status: "removed" }),
	modified("src/new-name.ts", { oldPath: "src/old-name.ts", status: "renamed" }),
	modified("assets/logo.png", { patch: "binary" }),
	modified("src/shared.ts"),
	modified("notes.txt"),
];
const identities = {
	"src/added.ts": { fileId: "file_added", ownerIds: ["sub_core"] },
	"src/removed.ts": { fileId: "file_removed", ownerIds: ["sub_core"] },
	"src/new-name.ts": { fileId: "file_renamed", ownerIds: ["sub_core"] },
	"assets/logo.png": { fileId: "file_logo", ownerIds: ["sub_web"] },
	"src/shared.ts": { fileId: "file_shared", ownerIds: ["sub_core", "sub_web"] },
	"notes.txt": { fileId: "file_notes", ownerIds: [] },
};

test("compareRevisions returns one file for every changed path", async () => {
	const { files, totals } = await compareRevisions(comparison, changeProvider(entries, identities));

	expect(files).toHaveLength(6);
	expect(totals.files).toBe(6);
	expect(files.map((file) => file.fileId).sort()).toEqual([
		"file_added",
		"file_logo",
		"file_notes",
		"file_removed",
		"file_renamed",
		"file_shared",
	]);
	expect(files.find((file) => file.fileId === "file_renamed")).toMatchObject({
		oldPath: "src/old-name.ts",
		newPath: "src/new-name.ts",
	});
	expect(files.find((file) => file.fileId === "file_shared")?.ownerIds).toEqual([
		"sub_core",
		"sub_web",
	]);
	expect(files.find((file) => file.fileId === "file_notes")?.ownerIds).toEqual([]);
});

test("compareRevisions returns files the contract accepts", async () => {
	const { files } = await compareRevisions(comparison, changeProvider(entries, identities));

	for (const file of files) {
		expect(validate("file-change", file)).toEqual({ ok: true, value: file });
	}
});

test("compareRevisions counts the files by status and by patch", async () => {
	const { totals } = await compareRevisions(comparison, changeProvider(entries, identities));

	expect(totals.byStatus).toEqual({ added: 1, removed: 1, modified: 3, renamed: 1 });
	expect(totals.byPatch).toEqual({ complete: 5, truncated: 0, binary: 1, inaccessible: 0 });
});

test("compareRevisions identifies a removed file on the base and every other on the head", async () => {
	const provider = changeProvider(entries, identities);
	await compareRevisions(comparison, provider);

	expect(provider.asked).toContainEqual({ revision: comparison.base, path: "src/removed.ts" });
	expect(provider.asked).toContainEqual({ revision: comparison.head, path: "src/new-name.ts" });
	expect(provider.asked.filter(({ revision }) => revision === comparison.base)).toHaveLength(1);
});

test("compareRevisions sorts files by path, by code point", async () => {
	// U+FF5E sorts after U+1F600 in UTF-16 units, and before it by code point.
	const paths = ["src/b.ts", "\u{1F600}.ts", "\uFF5E.ts", "src/B.ts", "notes.txt"];
	const provider = changeProvider(
		paths.map((path) => modified(path)),
		Object.fromEntries(paths.map((path) => [path, { fileId: path, ownerIds: [] }])),
	);
	const { files } = await compareRevisions(comparison, provider);

	expect(files.map((file) => file.newPath)).toEqual([
		"notes.txt",
		"src/B.ts",
		"src/b.ts",
		"\uFF5E.ts",
		"\u{1F600}.ts",
	]);
});

test("compareRevisions lists a removed file under its old path", async () => {
	const provider = changeProvider(
		[modified("a.ts"), modified("b.ts", { ...noNewSide, status: "removed" }), modified("c.ts")],
		{
			"a.ts": { fileId: "file_a", ownerIds: [] },
			"b.ts": { fileId: "file_b", ownerIds: [] },
			"c.ts": { fileId: "file_c", ownerIds: [] },
		},
	);
	const { files } = await compareRevisions(comparison, provider);

	expect(files.map((file) => file.fileId)).toEqual(["file_a", "file_b", "file_c"]);
});

test.each([
	["an added file with an old side", modified("src/a.ts", { status: "added" })],
	["an added file with no new side", modified("src/a.ts", { ...noNewSide, status: "added" })],
	["a removed file with a new side", modified("src/a.ts", { status: "removed" })],
	["a modified file with no old side", modified("src/a.ts", noOldSide)],
	["a modified file with two paths", modified("src/a.ts", { oldPath: "src/b.ts" })],
	["a renamed file with one path", modified("src/a.ts", { status: "renamed" })],
	["a side with a path and no blob", modified("src/a.ts", { oldBlob: null })],
])("compareRevisions throws for %s", async (_, entry) => {
	const provider = changeProvider([modified("src/ok.ts"), entry], {});

	const thrown = await compareRevisions(comparison, provider).catch((error: unknown) => error);
	expect(thrown).toBeInstanceOf(ReviewInputError);
	expect(thrown).toMatchObject({ path: "src/a.ts" });
});

test("compareRevisions throws for an entry with no path, and never drops it", async () => {
	const provider = changeProvider([modified("src/a.ts", { ...noOldSide, ...noNewSide })], {});

	await expect(compareRevisions(comparison, provider)).rejects.toThrow(
		"The change to a file with no path is modified, and its sides say otherwise.",
	);
});

test("compareRevisions throws when two entries share a path on one side", async () => {
	const twiceNew = changeProvider([modified("src/a.ts"), modified("src/a.ts")], {});
	const twiceOld = changeProvider(
		[
			modified("src/b.ts", { oldPath: "src/a.ts", status: "renamed" }),
			modified("src/c.ts", { oldPath: "src/a.ts", status: "renamed" }),
		],
		{},
	);

	await expect(compareRevisions(comparison, twiceNew)).rejects.toThrow(
		"The change to src/a.ts is listed twice on the old side.",
	);
	await expect(compareRevisions(comparison, twiceOld)).rejects.toThrow(
		"The change to src/a.ts is listed twice on the old side.",
	);
	const onlyNew = changeProvider(
		[
			modified("src/a.ts", { ...noOldSide, status: "added" }),
			modified("src/a.ts", { oldPath: "src/b.ts", status: "renamed" }),
		],
		{},
	);
	await expect(compareRevisions(comparison, onlyNew)).rejects.toThrow(
		"The change to src/a.ts is listed twice on the new side.",
	);
});

test("compareRevisions throws when two entries share a file ID", async () => {
	const provider = changeProvider([modified("src/a.ts"), modified("src/b.ts")], {
		"src/a.ts": { fileId: "file_same", ownerIds: [] },
		"src/b.ts": { fileId: "file_same", ownerIds: [] },
	});

	await expect(compareRevisions(comparison, provider)).rejects.toThrow(
		"The change to src/b.ts shares the file ID file_same with another.",
	);
});

test("compareRevisions rejects with the provider's own error", async () => {
	const failure = new Error("The repository is gone.");
	const provider = { ...changeProvider([], {}), changes: () => Promise.reject(failure) };

	await expect(compareRevisions(comparison, provider)).rejects.toBe(failure);
});
