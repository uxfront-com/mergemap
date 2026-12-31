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
	expect(local.files).toHaveLength(4);
	const pinned = { ...local.comparison, method: "provider" } as const;

	for (const policy of [
		"metadata-only",
		"structured-evidence",
		"selective-source",
		"full-analysis",
	] as const) {
		const projected = await projectSnapshot(
			{ manifest: local, behaviorChanges: [], evidence: [] },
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
