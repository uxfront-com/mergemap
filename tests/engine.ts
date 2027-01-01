import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { expect } from "vitest";

import { PROTOCOL_VERSION, validate } from "../packages/contracts/src";
import type { AnalyzerMessage } from "../packages/contracts/src";
import { openRepository } from "../packages/git/src";
import type { GitRepository } from "../packages/git/src";
import { createRepository } from "../packages/git/src/test-support";
import { openDraft } from "../packages/snapshot/src";
import type { DraftFile } from "../packages/snapshot/src";
import { temporaryStore } from "../packages/snapshot/src/test-support";
import { gitBlobId } from "./fixtures/digest";
import { encodeIndex } from "./scip";
import type { CaseIndex } from "./scip";

const root = join(import.meta.dirname, "..");
const request = { requestId: "req_1" };

/** How long a test on the engine may take: a cold run compiles it first. */
export const buildTime = 300_000;

/** The test build of the engine, whose adapters read a made-up language. */
export const withToy = ["--example", "with-adapter"];
/** The engine that ships. */
export const shipped = ["--bin", "mergemap-engine"];

// Cargo and rustup keep what they've installed under the real home folder, and a test can have
// another one by the time it runs the engine.
const home = process.env.HOME ?? "";
const { CARGO_HOME = join(home, ".cargo"), RUSTUP_HOME = join(home, ".rustup") } = process.env;
const cargoEnvironment = { ...process.env, CARGO_HOME, RUSTUP_HOME };

/** What the real engine answers about these files, each line checked against the contract. */
export async function askEngine(
	repository: Pick<GitRepository, "text">,
	{ base, head }: { base: string; head: string },
	files: Array<Pick<DraftFile, "fileId" | "side" | "path" | "blob">>,
	engine: Array<string>,
	indexes: Array<CaseIndex> = [],
): Promise<Array<AnalyzerMessage>> {
	const lines: Array<AnalyzerMessage> = [
		{ type: "analyze", ...request, protocolVersion: PROTOCOL_VERSION, base, head },
		...indexes.flatMap(({ name, commit, index }): Array<AnalyzerMessage> => [
			{
				type: "index",
				...request,
				name,
				commit: commit === "base" ? base : commit === "head" ? head : commit,
				content: "data",
			},
			{
				type: "chunk",
				...request,
				index: 0,
				last: true,
				data: encodeIndex(index).toString("base64"),
			},
		]),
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
		["run", "--quiet", "--locked", "-p", "mergemap-cli", ...engine],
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

/** The text of each file, by its path. */
export type Files = Record<string, string>;

/** What the real engine answers about one revision of these files. Each file's ID is its path. */
export function askAboutHead(
	files: Files,
	engine: Array<string>,
	indexes?: Array<CaseIndex>,
): Promise<Array<AnalyzerMessage>> {
	const texts = new Map<string, string>();
	const asked = Object.entries(files).map(([path, text]) => {
		const blob = gitBlobId(Buffer.from(text));
		texts.set(blob, text);
		return { fileId: path, side: "new" as const, path, blob };
	});
	const revisions = { base: "a".repeat(40), head: "b".repeat(40) };
	return askEngine({ text: async (blob) => texts.get(blob) }, revisions, asked, engine, indexes);
}

/**
 * A snapshot of two commits of these files, from Git through the real engine to the store. A test
 * that takes one calls `useHome` first, so Git never reads the real configuration.
 */
export async function snapshotOf(
	before: Files,
	after: Files,
	engine = shipped,
	indexes?: Array<CaseIndex>,
) {
	const repository = createRepository();
	const base = repository.commit(before);
	const head = repository.commit(after, base);
	const opened = await openRepository(repository.folder);
	const draft = await openDraft(opened, {
		repositoryId: "repo_1",
		revisions: { targetTip: base, base, head, method: "merge-base" },
	});
	const { snapshots } = await temporaryStore();
	const messages = await askEngine(opened, { base, head }, draft.files, engine, indexes);
	const { manifest } = await draft.finish(messages, snapshots);
	expect(await snapshots.manifest(manifest.snapshotId)).toEqual(manifest);
	return { repository, manifest, files: draft.files };
}
