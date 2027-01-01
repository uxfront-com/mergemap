import { expect, test } from "vitest";

import { edgesByShown, testFiles } from "./test-files";
import { madeUpReview } from "./test-support";

test("a review's test files are its changed and its unchanged ones, deleted ones too", () => {
	const { files, unchangedFiles } = madeUpReview().manifest;
	const [file] = files;
	const [unchanged] = unchangedFiles;
	if (file === undefined || unchanged === undefined) {
		throw new Error("The made-up review lacks a file.");
	}
	const gone = { ...file, fileId: "file_gone", oldPath: "src/gone.test.ts", newPath: null };
	const found = testFiles({
		files: [...files, gone],
		unchangedFiles: [unchanged, { ...unchanged, fileId: "file_kept", path: "tests/kept.ts" }],
	});
	expect([...found]).toEqual(["file_gone", "file_kept"]);
});

const edge = (id: string, sourceFileId: string, fileId: string) => ({
	id,
	kind: "imports" as const,
	sourceFileId,
	target: { kind: "file" as const, fileId },
	status: "resolved" as const,
	producer: { id: "typescript", version: "0.1.0" },
	anchors: [],
});

test("an edge is hidden with a hidden file at either end, and only then", () => {
	const target = { kind: "unresolved" as const, reference: "test" };
	const edges = [
		edge("outgoing", "test", "a"),
		edge("incoming", "a", "test"),
		edge("neither", "a", "b"),
		{ ...edge("missing", "a", "b"), target },
	];
	const { shown, hidden } = edgesByShown(edges, new Set(["test"]));
	expect(shown.map(({ id }) => id)).toEqual(["neither", "missing"]);
	expect(hidden.map(({ id }) => id)).toEqual(["outgoing", "incoming"]);
});
