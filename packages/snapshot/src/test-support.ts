import type {
	AnalyzerMessage,
	Capabilities,
	DependencyEdge,
	SnapshotManifest,
} from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import type { GitRepository } from "@mergemap/git";
import { temporaryFolder } from "@mergemap/git/test-support";
import type { TestRepository } from "@mergemap/git/test-support";
import { openStore } from "@mergemap/sqlite";
import type { LocalStore } from "@mergemap/sqlite";
import { onTestFinished } from "vitest";

import { openDraft } from "./draft";
import type { DraftFile, SnapshotDraft } from "./draft";

export { findingSummaryOf } from "./evidence";

const request = { requestId: "req_1" };

/** What an engine with no language adapter says of a file. */
const unread: Capabilities = {
	repository: { status: "available" },
	syntax: { status: "unavailable", reason: "No adapter reads this file." },
	semantics: { status: "unavailable", reason: "No adapter reads this file." },
	framework: { status: "unavailable", reason: "No adapter reads this file." },
	verification: { status: "unavailable", reason: "The engine runs no checks." },
};

export const coverageOf = (
	{ fileId, side }: Pick<DraftFile, "fileId" | "side">,
	capabilities: Partial<Capabilities> = {},
): AnalyzerMessage => ({
	type: "coverage",
	...request,
	side,
	coverage: { scope: { kind: "file", fileId }, capabilities: { ...unread, ...capabilities } },
});

export const complete = (version = "0.0.0+1"): AnalyzerMessage => ({
	type: "complete",
	...request,
	analyzers: [
		{ id: "mergemap-engine", version },
		{ id: "toy", version: "1.0.0" },
	],
});

export const failed: AnalyzerMessage = {
	type: "failed",
	...request,
	message: "It ran out of memory.",
};

/** A whole answer about a draft: what a test adds, and coverage of every other file. */
export function answerTo(
	{ files }: SnapshotDraft,
	...found: Array<AnalyzerMessage>
): Array<AnalyzerMessage> {
	const covered = new Set(
		found.flatMap((message) =>
			message.type === "coverage" && message.coverage.scope.kind === "file"
				? [`${message.side} ${message.coverage.scope.fileId}`]
				: [],
		),
	);
	const others = files.filter(({ side, fileId }) => !covered.has(`${side} ${fileId}`));
	return [...found, ...others.map((file) => coverageOf(file)), complete()];
}

/** The one file at a path of a side. */
export function fileAt(draft: SnapshotDraft, side: DraftFile["side"], path: string): DraftFile {
	const file = draft.files.find((it) => it.side === side && it.path === path);
	if (file === undefined) {
		throw new Error(`The draft has no ${path} on its ${side} side.`);
	}
	return file;
}

/** The facts of one import, as the engine writes them: its ID holds the status. */
export function imports(
	source: DraftFile,
	target: DraftFile | string,
	spans: Array<[start: number, end: number]>,
	fields: Partial<DependencyEdge> = {},
): AnalyzerMessage {
	const isFile = typeof target !== "string";
	const status = fields.status ?? (isFile ? "resolved" : "unresolved");
	const producer = { id: "toy", version: "1.0.0" };
	return {
		type: "facts",
		...request,
		fileId: source.fileId,
		side: source.side,
		producer,
		declarations: [],
		references: [],
		edges: [
			{
				edge: {
					id: JSON.stringify([source.fileId, isFile ? target.fileId : target, status]),
					kind: "imports",
					sourceFileId: source.fileId,
					target: isFile
						? { kind: "file", fileId: target.fileId }
						: { kind: "unresolved", reference: target },
					producer,
					anchors: [],
					...fields,
					status,
				},
				spans: spans.map(([start, end]) => ({ start, end })),
			},
		],
	};
}

/** A draft of two commits of a test repository. */
export async function draftOf(
	repository: TestRepository,
	base: string,
	head: string,
	opened?: GitRepository,
): Promise<SnapshotDraft> {
	return openDraft(opened ?? (await openRepository(repository.folder)), {
		repositoryId: "repo_1",
		revisions: { targetTip: base, base, head, method: "merge-base" },
	});
}

/** A store on disk, removed when the test ends. */
export async function temporaryStore(): Promise<LocalStore> {
	const store = await openStore({
		directory: temporaryFolder(),
		accountId: "account_1",
		workspaceId: "workspace_1",
	});
	onTestFinished(() => store.close());
	return store;
}

/** The saved snapshot of a draft, read back from the disk. */
export async function finished(
	draft: SnapshotDraft,
	messages: Iterable<AnalyzerMessage> = answerTo(draft),
): Promise<SnapshotManifest> {
	const { snapshots } = await temporaryStore();
	const { manifest } = await draft.finish(messages, snapshots);
	const saved = await snapshots.manifest(manifest.snapshotId);
	if (saved === undefined) {
		throw new Error("The snapshot wasn't saved.");
	}
	return saved;
}
