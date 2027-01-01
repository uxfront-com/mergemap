import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

import type { ReviewAnswer } from "../packages/api/src";
import { readSnapshotManifest, validate } from "../packages/contracts/src";
import type { SnapshotManifest } from "../packages/contracts/src";
import {
	createRepository,
	lines,
	temporaryFolder,
	useHome,
	write,
} from "../packages/git/src/test-support";
import type { TestRepository } from "../packages/git/src/test-support";
import { fileIdsOf, projectSnapshot } from "../packages/sync/src/project";
import { fixedSentences, isOwnReason } from "../packages/sync/src/reasons";
import { enter, startCommand } from "./command";
import type { RunningCommand } from "./command";

// What `@mergemap/sync` makes of a snapshot from the built command.

let started: Array<RunningCommand>;

beforeEach(() => {
	useHome();
	started = [];
});
afterEach(() => {
	for (const { child } of started) {
		child.kill("SIGKILL");
	}
});

function commitAll(repository: TestRepository): string {
	repository.git("add", "--all");
	repository.git("commit", "--quiet", "-m", "change");
	return repository.git("rev-parse", "HEAD");
}

/** The manifest the built command saves for a repository with owners, a rename and new files. */
async function commandManifest(): Promise<SnapshotManifest> {
	const repository = createRepository();
	repository.git("remote", "add", "origin", "https://github.com/acme/widgets.git");
	write(repository.folder, "src/orders/refund.ts", lines("refund", 20));
	write(repository.folder, "src/orders/moved.ts", lines("moved", 20));
	write(repository.folder, "docs/removed.md", "gone\n");
	const base = commitAll(repository);
	repository.git("branch", "target");
	write(
		repository.folder,
		"codespace.json",
		JSON.stringify({
			version: 1,
			systems: [
				{
					id: "sys_orders",
					name: "Order Desk",
					subsystems: [{ id: "sub_refunds", name: "Refund Desk", paths: ["src"] }],
				},
			],
		}),
	);
	write(repository.folder, "src/orders/refund.ts", `${lines("refund", 20)}one more\n`);
	repository.git("mv", "src/orders/moved.ts", "src/orders/renamed.ts");
	repository.git("rm", "--quiet", "docs/removed.md");
	write(repository.folder, "logo.png", Buffer.from([0x89, 0x50, 0, 1]));
	write(repository.folder, "src/orders/total.rb", "total = 1\n");
	write(repository.folder, "src/orders/lost.py", "from . import nowhere\n");
	write(repository.folder, "src/orders/lost.ts", 'import { a } from "./nowhere";\n');
	const head = commitAll(repository);

	const command = startCommand({
		cwd: repository.folder,
		args: ["--no-open", "--target", "target"],
		env: { ...process.env, MERGEMAP_HOME: temporaryFolder() },
	});
	started.push(command);
	const { call, reviewId } = await enter(await command.link());
	const { status, text } = await call(`/api/v1/reviews/${reviewId}`);
	expect(status, text).toBe(200);
	const { manifest }: ReviewAnswer = JSON.parse(text);
	expect(manifest.comparison).toMatchObject({ base, head });
	return manifest;
}

test("C14 the command's own manifest is a valid one under every policy", async () => {
	const local = await commandManifest();
	expect(local.files).toHaveLength(8);
	const pinned = { ...local.comparison, method: "provider" } as const;

	for (const policy of [
		"metadata-only",
		"structured-evidence",
		"selective-source",
		"full-analysis",
	] as const) {
		const projected = await projectSnapshot(
			{ manifest: local, behaviorChanges: [], evidence: [], patterns: [] },
			pinned,
			policy,
			fileIdsOf(local, pinned),
		);
		if ("failed" in projected) {
			throw new Error(projected.failed);
		}
		const { manifest } = projected;
		expect(validate("snapshot-manifest", manifest).ok).toBe(true);
		expect(readSnapshotManifest(manifest).files).toHaveLength(local.files.length);
		expect(manifest.snapshotId).not.toBe(local.snapshotId);
		expect(JSON.stringify(manifest).includes("refund")).toBe(policy !== "metadata-only");
	}
});

test("the real engine's own reasons arrive, under the strictest policy too", async () => {
	const local = await commandManifest();
	const pinned = { ...local.comparison, method: "provider" } as const;
	const fileIds = fileIdsOf(local, pinned);
	const projected = await projectSnapshot(
		{ manifest: local, behaviorChanges: [], evidence: [], patterns: [] },
		pinned,
		"metadata-only",
		fileIds,
	);
	if ("failed" in projected) {
		throw new Error(projected.failed);
	}
	const reasonOf = (path: string): string | undefined => {
		const file = local.files.find(({ newPath }) => newPath === path);
		const id = fileIds.sent.get(file?.fileId ?? "");
		const semantics = projected.manifest.coverage.find(
			({ scope }) => scope.kind === "file" && scope.fileId === id,
		)?.capabilities.semantics;
		return semantics?.status === "available" ? undefined : semantics?.reason;
	};
	expect(reasonOf("logo.png")).toBe("This file is binary.");
	expect(reasonOf("src/orders/total.rb")).toBe("No adapter reads this file.");
	expect(reasonOf("src/orders/lost.py")).toBe("1 unresolved reference.");
	expect(reasonOf("src/orders/lost.ts")).toBe("1 unresolved reference.");

	const reasons = local.coverage.flatMap(({ capabilities }) =>
		Object.values(capabilities).flatMap((it) => (it.status === "available" ? [] : [it.reason])),
	);
	expect(reasons.length).toBeGreaterThan(10);
	expect(reasons.filter((reason) => !isOwnReason(reason))).toEqual([]);
	expect(projected.withheld.filter(({ field }) => field.endsWith(".reason"))).toEqual([]);
});

/** What writes the sentences of each part of the list. */
const writers: Record<keyof typeof fixedSentences, Array<string>> = {
	engine: ["crates/engine/src/analysis.rs"],
	snapshot: ["packages/snapshot/src/coverage.ts"],
	typescript: [
		"crates/languages/typescript/src/lib.rs",
		"crates/languages/typescript/src/resolve.rs",
	],
	python: ["crates/languages/python/src/lib.rs", "crates/languages/python/src/resolve.rs"],
	http: ["crates/engine/src/http.rs", "crates/frameworks/src/lib.rs"],
};

test("each sentence that may leave is still the one its source writes", () => {
	for (const [writer, sentences] of Object.entries(fixedSentences)) {
		const source = writers[writer as keyof typeof fixedSentences]
			.map((path) => readFileSync(join(import.meta.dirname, "..", path), "utf8"))
			.join("\n")
			// The engine fills in an adapter's name.
			.replaceAll(/\{(?:id)?:\?\}/g, "{adapter}");
		const changed = sentences
			.map((sentence) => sentence.replace(/"(?:typescript|python)"/, "{adapter}"))
			.filter((sentence) => !source.includes(`"${sentence}"`));
		expect(changed, writer).toEqual([]);
	}
});
