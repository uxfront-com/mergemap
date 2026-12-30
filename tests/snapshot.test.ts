import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { beforeEach, expect, test } from "vitest";

import { PROTOCOL_VERSION, validate } from "../packages/contracts/src";
import type { AnalyzerMessage } from "../packages/contracts/src";
import { openRepository } from "../packages/git/src";
import type { GitRepository } from "../packages/git/src";
import { createRepository, useHome } from "../packages/git/src/test-support";
import { openDraft } from "../packages/snapshot/src";
import type { DraftFile } from "../packages/snapshot/src";
import { temporaryStore } from "../packages/snapshot/src/test-support";

const root = join(import.meta.dirname, "..");
// A cold run compiles the engine first.
const buildTime = 300_000;
const request = { requestId: "req_1" };

let cargoEnvironment: NodeJS.ProcessEnv = {};

beforeEach(() => {
	// Cargo and rustup keep what they've installed under the real home folder.
	const home = process.env.HOME ?? "";
	const { CARGO_HOME = join(home, ".cargo"), RUSTUP_HOME = join(home, ".rustup") } = process.env;
	cargoEnvironment = { ...process.env, CARGO_HOME, RUSTUP_HOME };
	useHome();
});

/** What the real engine answers about a draft's files, with the adapters of its test build. */
async function analyze(
	repository: GitRepository,
	{ base, head }: { base: string; head: string },
	files: Array<DraftFile>,
): Promise<Array<AnalyzerMessage>> {
	const lines: Array<AnalyzerMessage> = [
		{ type: "analyze", ...request, protocolVersion: PROTOCOL_VERSION, base, head },
	];
	for (const { fileId, side, path, blob } of files) {
		const file = { ...request, fileId, side };
		const data = await repository.text(blob);
		lines.push(
			{ type: "file", ...file, path, blob, content: data === undefined ? "binary" : "text" },
			...(data === undefined
				? []
				: [{ type: "source" as const, ...file, index: 0, last: true, data }]),
		);
	}
	lines.push({ type: "end", ...request, files: files.length });
	const { stdout, stderr } = spawnSync(
		"cargo",
		["run", "--quiet", "--locked", "-p", "mergemap-cli", "--example", "with-adapter"],
		{
			cwd: root,
			encoding: "utf8",
			env: cargoEnvironment,
			input: lines.map((line) => `${JSON.stringify(line)}\n`).join(""),
		},
	);
	expect(stderr).toBe("");
	return stdout
		.trimEnd()
		.split("\n")
		.map((line) => {
			const result = validate("analyzer-message", JSON.parse(line));
			if (!result.ok) {
				throw new Error(`The engine wrote a line the contract refuses: ${line}`);
			}
			return result.value;
		});
}

test(
	"C9 a guess the head proves is one edge, from Git through the real engine to the store",
	{ timeout: buildTime },
	async () => {
		const repository = createRepository();
		const kept = { "b.toy": "def b\n", "c.toy": "é 😀\nuse b\n" };
		const base = repository.commit({ ...kept, "a.toy": "maybe b\n" });
		const head = repository.commit({ ...kept, "a.toy": "def a\nuse b\n" }, base);
		const opened = await openRepository(repository.folder);
		const draft = await openDraft(opened, {
			repositoryId: "repo_1",
			revisions: { targetTip: base, base, head, method: "merge-base" },
		});
		const { snapshots } = await temporaryStore();
		const messages = await analyze(opened, { base, head }, draft.files);
		const { manifest } = await draft.finish(messages, snapshots);
		const idOf = (path: string) => draft.files.find((file) => file.path === path)?.fileId;
		const linesOf = (source: string) =>
			manifest.edges
				.find((edge) => edge.sourceFileId === idOf(source))
				?.anchors.map(({ target }) =>
					target.kind === "lines" ? [target.side, target.startLine] : [],
				);

		expect(manifest.edges).toHaveLength(2);
		expect(manifest.edges.find((edge) => edge.sourceFileId === idOf("a.toy"))).toMatchObject({
			status: "resolved",
			oldStatus: "candidate",
			target: { kind: "file", fileId: idOf("b.toy") },
		});
		expect(linesOf("a.toy")).toEqual([
			["old", 1],
			["new", 2],
		]);
		expect(linesOf("c.toy")).toEqual([
			["old", 2],
			["new", 2],
		]);
		expect(manifest.unchangedFiles.map(({ path }) => path)).toEqual(["b.toy", "c.toy"]);
		expect(manifest.analyzers.map(({ id }) => id)).toEqual(["mergemap-engine", "counter", "toy"]);
		expect(manifest.comparison.engineVersion).toMatch(/^0\.0\.0\+[0-9a-f]{16}$/);
		expect(await snapshots.manifest(manifest.snapshotId)).toEqual(manifest);
	},
);
