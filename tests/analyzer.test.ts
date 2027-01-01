import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, onTestFinished, test } from "vitest";

import { analyze } from "../packages/analyzer/src";
import type {
	Analysis,
	AnalysisFile,
	AnalysisRequest,
	FileContent,
} from "../packages/analyzer/src";
import { analyzeWith } from "../packages/analyzer/src/analyze";
import { fakeEngine, fileAt, requestOf } from "../packages/analyzer/src/test-support";
import { openRepository } from "../packages/git/src";
import {
	comparisonOf,
	createRepository,
	everyKindOfChange,
	useHome,
} from "../packages/git/src/test-support";
import { openStore } from "../packages/sqlite/src";
import { locationIn, manifestOf } from "../packages/sqlite/src/test-support";

// What needs the real engine, or another package that Turborepo wouldn't watch for
// `packages/analyzer`. Run `pnpm run build` first, which builds the engine.

/** A busy machine can make a large request slow. */
const TIME_LIMIT = 120_000;
const MIB = 1024 * 1024;

const TOO_LARGE = "This file is too large to read.";

/** The request a caller makes from a local repository, with each file's text read by its blob. */
async function requestFrom(folder: string, base: string, head: string): Promise<AnalysisRequest> {
	const repository = await openRepository(folder);
	const changes = await repository.changes(comparisonOf(base, head));
	const patches = new Map<string, "complete" | "truncated" | "binary" | "inaccessible">();
	const changed = changes.flatMap((change, index): Array<AnalysisFile> => {
		const fileId = `file_${index}`;
		patches.set(fileId, change.patch);
		const { oldPath, oldBlob, newPath, newBlob } = change;
		return [
			...(oldPath !== null && oldBlob !== null
				? [{ fileId, side: "old" as const, path: oldPath, blob: oldBlob }]
				: []),
			...(newPath !== null && newBlob !== null
				? [{ fileId, side: "new" as const, path: newPath, blob: newBlob }]
				: []),
		];
	});
	return {
		base,
		head,
		changed,
		async read({ fileId, blob }): Promise<FileContent> {
			const text = await repository.text(blob);
			if (text !== undefined) {
				return { content: "text", text };
			}
			return { content: patches.get(fileId) === "binary" ? "binary" : "inaccessible" };
		},
	};
}

/** The side and ID of each file the engine covered, with why it has no syntax. */
const covered = ({ messages }: Analysis) =>
	messages.flatMap((message) => {
		if (message.type !== "coverage" || message.coverage.scope.kind !== "file") {
			return [];
		}
		const { syntax } = message.coverage.capabilities;
		return [
			{
				file: `${message.side} ${message.coverage.scope.fileId}`,
				reason: syntax.status === "available" ? "" : syntax.reason,
			},
		];
	});

test(
	"the real engine covers every file and side of a comparison",
	{ timeout: TIME_LIMIT },
	async () => {
		useHome();
		const { repository, base, head } = everyKindOfChange();
		const request = await requestFrom(repository.folder, base, head);
		const contents = new Map<string, string>();
		const analysis = await analyze({
			...request,
			async read(file) {
				const answer = await request.read(file);
				contents.set(
					`${file.side} ${file.path}`,
					answer.content === "text" && answer.text === "" ? "empty" : answer.content,
				);
				return answer;
			},
		});

		// The comparison holds each kind of file this has to cover.
		expect(Object.fromEntries(contents)).toMatchObject({
			"new added.txt": "text",
			"old removed.txt": "text",
			"old moved/from.txt": "text",
			"new moved/to.txt": "text",
			"new image.bin": "binary",
			"new empty.txt": "empty",
			"new module": "inaccessible",
		});
		expect(contents.has("old added.txt")).toBe(false);
		expect(contents.has("new removed.txt")).toBe(false);

		const files = covered(analysis).map(({ file }) => file);
		expect(files).toHaveLength(request.changed.length);
		expect(new Set(files)).toEqual(
			new Set(request.changed.map(({ side, fileId }) => `${side} ${fileId}`)),
		);
		expect(analysis.messages.at(-1)).toMatchObject({
			type: "complete",
			analyzers: [{ id: "mergemap-engine" }, { id: "python" }, { id: "typescript" }],
		});
		expect(analysis).toMatchObject({ leftOut: 0, log: "" });
	},
);

test("the size limit: a file over 10 MiB goes as truncated", { timeout: TIME_LIMIT }, async () => {
	const analysis = await analyze({
		...requestOf(2),
		read: async ({ fileId }) => ({
			content: "text",
			text: "a".repeat(10 * MIB + (fileId === "file_0" ? 1 : 0)),
		}),
	});
	expect(covered(analysis)).toEqual([
		{ file: "new file_0", reason: TOO_LARGE },
		{ file: "new file_1", reason: expect.not.stringContaining(TOO_LARGE) },
	]);
});

test(
	"the size limit: files go as truncated once the request is near 512 MiB",
	{ timeout: TIME_LIMIT },
	async () => {
		const text = "a".repeat(Math.floor(9.9 * MIB));
		const analysis = await analyze({
			...requestOf(60),
			read: async () => ({ content: "text", text }),
		});
		const reasons = covered(analysis).map(({ reason }) => reason === TOO_LARGE);
		// 51 files of 9.9 MiB fit in 512 MiB, and the lines around their text take little.
		expect(reasons).toEqual([...Array(51).fill(false), ...Array(9).fill(true)]);
		expect(analysis.messages.at(-1)?.type).toBe("complete");
	},
);

test("the line limit: facts over 1 MiB come whole", { timeout: TIME_LIMIT }, async () => {
	const calls = 50_000;
	const analysis = await analyze({
		...requestOf(1),
		read: async () => ({ content: "text", text: "f();\n".repeat(calls) }),
	});
	const facts = analysis.messages.filter((message) => message.type === "facts");
	expect(JSON.stringify(facts).length).toBeGreaterThan(MIB);
	expect(facts.flatMap(({ references }) => references.map(({ span }) => span.start))).toEqual(
		Array.from({ length: calls }, (_, index) => index * "f();\n".length),
	);
	expect(covered(analysis)).toEqual([{ file: "new file_0", reason: "" }]);
	expect(analysis.messages.at(-1)?.type).toBe("complete");
});

test("the file limit: 200,000 files each get an answer", { timeout: TIME_LIMIT }, async () => {
	const files = Array.from({ length: 200_001 }, (_, index) => fileAt(index));
	const analysis = await analyze({
		...requestOf(0),
		changed: files.slice(0, 1000),
		unchanged: files.slice(1000),
		read: async () => ({ content: "text", text: "" }),
	});
	expect(analysis.leftOut).toBe(1);
	// The facts and the coverage of each file, the coverage of the root, then the end.
	expect(analysis.messages).toHaveLength(400_002);
});

test.each([
	["an interrupted answer", "cut line"],
	["a killed engine", "killed"],
])("%s keeps the last snapshot", async (_name, behavior) => {
	const directory = mkdtempSync(join(tmpdir(), "mergemap-last-snapshot-"));
	onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
	const store = await openStore(locationIn(directory));
	onTestFinished(() => store.close());
	const manifest = manifestOf("snap_1");
	const { fileId } = manifest.files[0] ?? { fileId: "" };
	await store.snapshots.save(manifest, [{ fileId, text: "the patch" }]);

	// What a caller does: it saves the next snapshot from an analysis, so only from a whole one.
	const next = async () => {
		await analyzeWith(fakeEngine(behavior, directory), requestOf(2));
		await store.snapshots.save({ ...manifestOf("snap_2"), files: [] }, []);
	};
	await expect(next()).rejects.toMatchObject({ code: "crashed" });

	expect(await store.snapshots.latest(manifest.comparison.id)).toEqual(manifest);
	expect(await store.snapshots.patch("snap_1", fileId)).toBe("the patch");
});

test("an analysis runs nothing of the repository's", async () => {
	useHome();
	const repository = createRepository();
	const marker = join(repository.folder, "marker");
	const script = "echo ran > marker";
	const names = ["preinstall", "install", "postinstall", "prepare", "build", "test"];
	const scripts = Object.fromEntries(names.map((name) => [name, script]));
	const base = repository.commit({ "package.json": JSON.stringify({ name: "before", scripts }) });
	const head = repository.commit(
		{ "package.json": JSON.stringify({ name: "after", scripts }), "index.js": "export {};\n" },
		base,
	);
	repository.git("reset", "--quiet", "--hard", head);

	// From inside the checkout, where a tool that ran a script would find it.
	const before = process.cwd();
	process.chdir(repository.folder);
	onTestFinished(() => process.chdir(before));
	const analysis = await analyze(await requestFrom(repository.folder, base, head));
	expect(covered(analysis)).toHaveLength(3);
	expect(existsSync(marker)).toBe(false);

	// The marker is one a script would really leave.
	execFileSync("sh", ["-c", scripts.test ?? ""], { cwd: repository.folder });
	expect(existsSync(marker)).toBe(true);
});
