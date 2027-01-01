import { madeUpReview } from "@mergemap/api/made-up-review";
import type { FileChange, SnapshotManifest } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { expect, test } from "vitest";

import { patternsIn } from "./patterns";

/** A comparison whose files all have one edit, and a repository with their texts. */
async function repeated(count: number, filler = "") {
	const { manifest } = await madeUpReview();
	const [file] = manifest.files;
	const texts = new Map<string, string>();
	const files = Array.from({ length: count }, (_, index): FileChange => {
		const [oldBlob, newBlob] = [`old_${index}`, `new_${index}`];
		texts.set(oldBlob, `use(oldClock);\n${filler}`);
		texts.set(newBlob, `use(newClock);\n${filler}`);
		const path = `src/${index}.ts`;
		const sides = { oldPath: path, newPath: path, oldBlob, newBlob };
		return { ...(file as FileChange), ...sides, fileId: `file_${index}` };
	});
	/** The blobs of each call. */
	const asked: Array<Array<string>> = [];
	const repository: Pick<GitRepository, "texts"> = {
		async texts(blobs, receive) {
			asked.push(blobs);
			for (const blob of blobs) {
				receive(blob, texts.get(blob));
			}
		},
	};
	return { manifest: { ...manifest, files } satisfies SnapshotManifest, repository, asked };
}

const unexpected = (error: unknown) => {
	throw error;
};

test("the files with the same edit are one group, read many at a time", async () => {
	const { manifest, repository, asked } = await repeated(150);

	const { patterns, notice } = await patternsIn(repository, manifest, unexpected);

	expect(patterns.map(({ ruleId, matches }) => [ruleId, matches.length])).toEqual([
		["replace-text", 150],
	]);
	expect(notice).toBeUndefined();
	expect(asked.map((blobs) => blobs.length)).toEqual([200, 100]);
});

test("a change with too much text has no group, says so, and isn't read to its end", async () => {
	const filler = "a line that stays\n".repeat(20_000);
	const { manifest, repository, asked } = await repeated(300, filler);

	const found = await patternsIn(repository, manifest, unexpected);

	expect(found).toEqual({
		patterns: [],
		notice: "This change is too large to look for repeated edits.",
	});
	expect(asked).toHaveLength(1);
});

test("a repository that can't be read gives no group, says so, and is reported", async () => {
	const { manifest } = await repeated(3);
	const failure = new Error("The texts can't be read.");
	const reported: Array<unknown> = [];
	const repository = {
		texts: async () => {
			throw failure;
		},
	};

	const found = await patternsIn(repository, manifest, (error) => reported.push(error));

	expect(found).toEqual({ patterns: [], notice: "Repeated edits couldn't be looked for." });
	expect(reported).toEqual([failure]);
});
