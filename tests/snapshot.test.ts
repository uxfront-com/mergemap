import { spawnSync } from "node:child_process";
import { join } from "node:path";

import { beforeEach, expect, test } from "vitest";

import { PROTOCOL_VERSION, validate } from "../packages/contracts/src";
import type { AnalyzerMessage, SnapshotManifest } from "../packages/contracts/src";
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

/** The test build of the engine, whose adapters read a made-up language. */
const withToy = ["--example", "with-adapter"];
/** The engine that ships. */
const shipped = ["--bin", "mergemap-engine"];

/** What the real engine answers about a draft's files. */
async function analyze(
	repository: GitRepository,
	{ base, head }: { base: string; head: string },
	files: Array<DraftFile>,
	engine: Array<string> = withToy,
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

test(
	"C9 a guess the head proves is one edge, from Git through the real engine to the store",
	{ timeout: buildTime },
	async () => {
		const repository = createRepository();
		const kept = { "b.toy": "def b\n", "c.toy": "é 😀\nuse a\n", "d.toy": "use b\n" };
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

		// The link from `d.toy` to `b.toy` is one the change doesn't touch.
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

type Files = Record<string, string>;

/** A snapshot of two commits of these files, from Git through the real engine to the store. */
async function snapshotOf(before: Files, after: Files, engine = shipped) {
	const repository = createRepository();
	const base = repository.commit(before);
	const head = repository.commit(after, base);
	const opened = await openRepository(repository.folder);
	const draft = await openDraft(opened, {
		repositoryId: "repo_1",
		revisions: { targetTip: base, base, head, method: "merge-base" },
	});
	const { snapshots } = await temporaryStore();
	const messages = await analyze(opened, { base, head }, draft.files, engine);
	const { manifest } = await draft.finish(messages, snapshots);
	expect(await snapshots.manifest(manifest.snapshotId)).toEqual(manifest);
	return { repository, manifest, files: draft.files };
}

/** Each edge as `source > target oldStatus/status sides`, with a `?` before a name nobody found. */
function asRead({ manifest, files }: { manifest: SnapshotManifest; files: Array<DraftFile> }) {
	const pathOf = (id: string) => files.find(({ fileId }) => fileId === id)?.path;
	return manifest.edges
		.map(({ sourceFileId, target, status, oldStatus = "-", anchors }) => {
			const end = target.kind === "file" ? pathOf(target.fileId) : `?${target.reference}`;
			const sides = anchors.map((it) => (it.target.kind === "lines" ? it.target.side : ""));
			return `${pathOf(sourceFileId)} > ${end} ${oldStatus}/${status} ${sides.join()}`;
		})
		.sort();
}
const edgesOf = async (...given: Parameters<typeof snapshotOf>) =>
	asRead(await snapshotOf(...given));

const empty = "export {};\n";
const aliases = (paths: Record<string, string>) =>
	JSON.stringify({
		compilerOptions: {
			paths: Object.fromEntries(Object.entries(paths).map(([key, target]) => [key, [target]])),
		},
	});
const declares = (dependencies: Record<string, string>) => JSON.stringify({ dependencies });

test(
	"C5 each anchor of an import names its side and its blob",
	{ timeout: buildTime },
	async () => {
		const [before, after] = ['import "./b";\n', '\nimport "./b";\n'];
		const { repository, manifest } = await snapshotOf(
			{ "a.ts": before, "b.ts": empty },
			{ "a.ts": after, "b.ts": empty },
		);

		expect(manifest.edges).toHaveLength(1);
		const [edge] = manifest.edges;
		expect(edge).toMatchObject({
			kind: "imports",
			status: "resolved",
			producer: { id: "typescript", version: expect.stringMatching(/^0\.0\.0\+[0-9a-f]{16}$/) },
		});
		expect(edge?.anchors).toEqual([
			expect.objectContaining({
				blob: repository.blob(before),
				target: expect.objectContaining({ kind: "lines", side: "old", startLine: 1, endLine: 1 }),
			}),
			expect.objectContaining({
				blob: repository.blob(after),
				target: expect.objectContaining({ kind: "lines", side: "new", startLine: 2, endLine: 2 }),
			}),
		]);
	},
);

test(
	"C11 a resolver that fails on the head leaves the base's edges unknown",
	{ timeout: buildTime },
	async () => {
		const before = { "a.toy": "use b\nuse gone\n", "b.toy": "def b\n" };
		const found = await snapshotOf(
			before,
			{ ...before, "a.toy": "use b\nuse gone\nstuck\n" },
			withToy,
		);

		expect(asRead(found)).toEqual([
			"a.toy > ?gone -/unresolved old",
			"a.toy > b.toy resolved/unresolved old",
		]);
		const { capabilities } = found.manifest.coverage[0] ?? {};
		expect(capabilities?.semantics).toEqual({
			status: "partial",
			reason: `Head: The adapter "toy" failed to link this side's files.`,
		});
	},
);

test("C11 an import that the head repairs isn't unknown", { timeout: buildTime }, async () => {
	const added = { "a.toy": "use b\n" };
	expect(await edgesOf(added, { ...added, "b.toy": "def b\n" }, withToy)).toEqual([
		"a.toy > b.toy -/resolved new",
	]);

	// Only the config changes, and adds the alias.
	const files = { "a.ts": 'import "@/b";\n', "one/b.ts": empty };
	const repaired = { ...files, "tsconfig.json": aliases({ "@/*": "./one/*" }) };
	expect(await edgesOf({ ...files, "tsconfig.json": "{}" }, repaired)).toEqual([
		"a.ts > one/b.ts -/resolved new",
	]);
});

test("C11 an import that the head exempts isn't unknown", { timeout: buildTime }, async () => {
	const files = { "a.ts": 'import "vue";\nimport "./gone";\n' };
	expect(
		await edgesOf(
			{ ...files, "package.json": "{}" },
			{ ...files, "package.json": declares({ vue: "3" }) },
		),
	).toEqual([]);
});

const local = {
	"a.ts": 'import "x";\n',
	"package.json": declares({ x: "workspace:*" }),
	"x/package.json": JSON.stringify({ name: "x" }),
	"x/index.ts": empty,
};
const toOne = {
	"tsconfig.json": aliases({ "@/*": "./one/*" }),
	"a.ts": 'import "@/b";\n',
	"one/b.ts": empty,
	"two/b.ts": empty,
};
const unknownPackage = "a.ts > x/index.ts resolved/unresolved old";

test.each<[name: string, before: Files, after: Files, edges: Array<string>]>([
	[
		"its text can't be parsed",
		{ "a.ts": 'import "./b";\n', "b.ts": empty },
		{ "a.ts": "<<<<<<<\n", "b.ts": empty },
		["a.ts > b.ts resolved/unresolved old"],
	],
	[
		"its config is broken",
		toOne,
		{ ...toOne, "tsconfig.json": "{ nope" },
		["a.ts > ?@/b -/unresolved new", "a.ts > one/b.ts resolved/unresolved old"],
	],
	[
		"a package of the workspace is renamed",
		local,
		{ ...local, "x/package.json": JSON.stringify({ name: "y" }) },
		["a.ts > ?x -/unresolved new", unknownPackage],
	],
	[
		"a package of the workspace is deleted",
		local,
		{ "a.ts": local["a.ts"], "package.json": local["package.json"] },
		["a.ts > ?x -/unresolved new", unknownPackage],
	],
	[
		"the `package.json` of a package of the workspace is broken",
		local,
		{ ...local, "x/package.json": "{ nope" },
		["a.ts > ?x -/unresolved new", unknownPackage],
	],
	[
		"a package moved out of the repository",
		local,
		{ "a.ts": local["a.ts"], "package.json": declares({ x: "^1.0.0" }) },
		[unknownPackage],
	],
	[
		"a broken alias has the name of a package from outside",
		{
			"a.ts": local["a.ts"],
			"package.json": declares({ x: "1" }),
			"tsconfig.json": aliases({ x: "./x/index.ts" }),
			"x/index.ts": empty,
		},
		{
			"a.ts": local["a.ts"],
			"package.json": declares({ x: "1" }),
			"tsconfig.json": "{ nope",
			"x/index.ts": empty,
		},
		[unknownPackage],
	],
])(
	"C12 one file the head can't confirm keeps its edges, unknown: %s",
	{ timeout: buildTime },
	async (_, before, after, edges) => {
		expect(await edgesOf(before, after)).toEqual(edges);
	},
);

test("C13 an import that is gone reads as removed", { timeout: buildTime }, async () => {
	const files = { "a.ts": 'import "./b";\nimport "./gone";\n', "b.ts": empty };
	const removed = ["a.ts > b.ts -/resolved old"];
	expect(await edgesOf(files, { ...files, "a.ts": empty })).toEqual(removed);
	expect(await edgesOf(files, { "b.ts": empty })).toEqual(removed);
});

test(
	"C14 a changed alias moves the link of an unchanged file",
	{ timeout: buildTime },
	async () => {
		const toTwo = { ...toOne, "tsconfig.json": aliases({ "@/*": "./two/*" }) };
		const found = await snapshotOf(toOne, toTwo);
		expect(asRead(found)).toEqual([
			"a.ts > one/b.ts -/resolved old",
			"a.ts > two/b.ts -/resolved new",
		]);
		expect(found.manifest.unchangedFiles.map(({ path }) => path)).toEqual([
			"a.ts",
			"one/b.ts",
			"two/b.ts",
		]);
	},
);
