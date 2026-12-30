import { validate } from "@mergemap/contracts";
import type { FilePatch } from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import type { GitRepository } from "@mergemap/git";
import {
	clone,
	createRepository,
	everyKindOfChange,
	lines,
	useHome,
} from "@mergemap/git/test-support";
import type { TestRepository } from "@mergemap/git/test-support";
import { beforeEach, expect, test } from "vitest";

import { answerTo, draftOf, temporaryStore } from "./test-support";

beforeEach(() => {
	useHome();
});

/** A saved snapshot, and a way to read its patches back by the path of their file. */
async function saved(
	repository: TestRepository,
	base: string,
	head: string,
	opened?: GitRepository,
) {
	const { snapshots } = await temporaryStore();
	const draft = await draftOf(repository, base, head, opened);
	const { manifest } = await draft.finish(answerTo(draft), snapshots);
	const fileOf = (path: string) => {
		const file = manifest.files.find(({ oldPath, newPath }) => (newPath ?? oldPath) === path);
		if (file === undefined) {
			throw new Error(`The snapshot has no ${path}.`);
		}
		return file;
	};
	const patchOf = async (path: string): Promise<FilePatch | undefined> => {
		const text = await snapshots.patch(manifest.snapshotId, fileOf(path).fileId);
		if (text === undefined) {
			return undefined;
		}
		const result = validate("file-patch", JSON.parse(text));
		if (!result.ok) {
			throw new Error(`The patch of ${path} isn't one the contract takes.`);
		}
		return result.value;
	};
	return { manifest, fileOf, patchOf };
}

/** One side of a patch put together: every line of it but the other side's. */
const sideOf = (patch: FilePatch | undefined, other: "added" | "removed"): string =>
	patch?.content.kind === "hunks"
		? patch.content.hunks
				.flatMap((hunk) => hunk.lines)
				.filter(({ kind }) => kind !== other)
				.map(({ text }) => text)
				.join("")
		: "";

test("C12 the manifest holds no patch text, and each patch reads back by file ID", async () => {
	const repository = createRepository();
	const base = repository.commit({ "a.ts": "one\nMARKER old\n", "gone.ts": "MARKER gone\n" });
	const head = repository.commit({ "a.ts": "one\nMARKER é\r\n", "new.ts": "MARKER new" }, base);
	const { manifest, fileOf, patchOf } = await saved(repository, base, head);

	expect(JSON.stringify(manifest)).not.toContain("MARKER");
	for (const [path, old, new_, changedLines] of [
		["a.ts", "one\nMARKER old\n", "one\nMARKER é\r\n", { added: 1, removed: 1 }],
		["gone.ts", "MARKER gone\n", "", { added: 0, removed: 1 }],
		["new.ts", "", "MARKER new", { added: 1, removed: 0 }],
	] as const) {
		const patch = await patchOf(path);
		expect(patch).toMatchObject({
			comparisonId: manifest.comparison.id,
			fileId: fileOf(path).fileId,
			patchDigest: fileOf(path).patchDigest,
		});
		expect(sideOf(patch, "added")).toBe(old);
		expect(sideOf(patch, "removed")).toBe(new_);
		expect(fileOf(path).changedLines).toEqual(changedLines);
	}
});

test("C12 a comparison of more files than one batch has every patch", async () => {
	const names = Array.from({ length: 201 }, (_, index) => `f${index}.ts`);
	const files = (word: string) =>
		Object.fromEntries(names.map((name) => [name, `${word} ${name}\n`]));
	const repository = createRepository();
	const base = repository.commit(files("before"));
	const head = repository.commit(files("after"), base);
	const { manifest, patchOf } = await saved(repository, base, head);

	expect(manifest.files).toHaveLength(names.length);
	for (const name of names) {
		expect(sideOf(await patchOf(name), "removed")).toBe(`after ${name}\n`);
	}
});

test("C13 a binary and an inaccessible file keep their state and have no patch", async () => {
	const { repository, base, head } = everyKindOfChange();
	const { fileOf, patchOf } = await saved(repository, base, head);

	for (const [path, state] of [
		["image.bin", "binary"],
		["module", "inaccessible"],
	] as const) {
		expect(fileOf(path)).toMatchObject({ patch: state, coverage: "partial" });
		expect(fileOf(path)).not.toHaveProperty("changedLines");
		expect(await patchOf(path)).toBeUndefined();
	}
});

test("C13 a blob a partial clone lacks leaves its file inaccessible, with no patch", async () => {
	const source = createRepository();
	source.git("config", "uploadpack.allowFilter", "true");
	const base = source.commit({ "a.ts": "before\n" });
	const head = source.commit({ "a.ts": "after\n" }, base);
	source.git("update-ref", "refs/heads/main", head);
	const partial = clone(source, "--bare", "--filter=blob:none");
	const { fileOf, patchOf } = await saved(partial, base, head);

	expect(fileOf("a.ts").patch).toBe("inaccessible");
	expect(await patchOf("a.ts")).toBeUndefined();
});

test("C13 a truncated file keeps its state and has no patch, though its text is there", async () => {
	const repository = createRepository();
	const base = repository.commit({ "big.txt": "before\n", "small.txt": "before\n" });
	const head = repository.commit({ "big.txt": "after\n", "small.txt": "after\n" }, base);
	const opened = await openRepository(repository.folder);
	// Git gives this state past 100 MiB, which the tests of `@mergemap/git` cover.
	const { fileOf, patchOf } = await saved(repository, base, head, {
		...opened,
		changes: async (comparison) =>
			(await opened.changes(comparison)).map((change) =>
				change.newPath === "big.txt" ? { ...change, patch: "truncated" } : change,
			),
	});

	expect(fileOf("big.txt").patch).toBe("truncated");
	expect(await patchOf("big.txt")).toBeUndefined();
	expect(await patchOf("small.txt")).toBeDefined();
});

test("C13 a pure rename and a changed mode have a patch with no hunk", async () => {
	const repository = createRepository();
	const text = lines("kept", 5);
	const base = repository.commit({ "from.ts": text, "run.sh": "echo\n" });
	const head = repository.commit(
		{ "to.ts": text, "run.sh": { mode: "100755", content: "echo\n" }, "empty.txt": "" },
		base,
	);
	const { fileOf, patchOf } = await saved(repository, base, head);

	expect(fileOf("to.ts").status).toBe("renamed");
	for (const path of ["to.ts", "run.sh", "empty.txt"]) {
		expect(await patchOf(path)).toMatchObject({ content: { kind: "hunks", hunks: [] } });
		expect(fileOf(path).changedLines).toEqual({ added: 0, removed: 0 });
	}
});

test("a complete file whose text is gone by then saves nothing", async () => {
	const repository = createRepository();
	const base = repository.commit({ "a.ts": "before\n" });
	const head = repository.commit({ "a.ts": "after\n" }, base);
	const opened = await openRepository(repository.folder);
	const lost = repository.blob("after\n");
	const draft = await draftOf(repository, base, head, {
		...opened,
		texts: (blobs, receive) =>
			opened.texts(blobs, (blob, text) => receive(blob, blob === lost ? undefined : text)),
	});

	await expect(
		draft.finish(answerTo(draft), { save: () => expect.unreachable() }),
	).rejects.toMatchObject({
		code: "missing-text",
		message: "The text of a.ts can't be read any more, so its patch can't be made.",
	});
});
