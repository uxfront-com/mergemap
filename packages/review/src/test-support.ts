import type { Comparison, DependencyEdge, FileChange, ReviewMark } from "@mergemap/contracts";

import type { ChangedPath, ChangeProvider, MarkScope, MarkStore, SourceProvider } from "./ports";

/** A blob ID or a revision made of one hex digit, like the contract's examples. */
export const objectId = (digit: string): string => digit.repeat(40);

/** A blob ID that is a number in hex, for a test with many files. */
export const blobId = (number: number): string => number.toString(16).padStart(40, "0");

/** A digest made of one hex digit. */
export const digestOf = (digit: string): string => `sha256:${digit.repeat(64)}`;

export const comparison: Comparison = {
	id: "cmp_1",
	repositoryId: "repo_1",
	targetTip: objectId("a"),
	base: objectId("b"),
	head: objectId("c"),
	method: "merge-base",
	permissions: { base: "full", head: "full" },
	engineVersion: "0.1.0",
	configurationVersion: "1",
	schemaVersion: "2.0.0",
};

/** A modified file at `src/<name>.ts`, with any field replaced. */
export function fileChange(name: string, fields: Partial<FileChange> = {}): FileChange {
	return {
		fileId: `file_${name}`,
		oldPath: `src/${name}.ts`,
		newPath: `src/${name}.ts`,
		oldBlob: objectId("1"),
		newBlob: objectId("2"),
		oldMode: "100644",
		newMode: "100644",
		status: "modified",
		patch: "complete",
		patchDigest: digestOf("3"),
		ownerIds: ["sub_core"],
		coverage: "complete",
		...fields,
	};
}

/** A resolved edge between two files, named `edge_<source>_<target>`, with any field replaced. */
export function edge(
	source: string,
	target: string,
	fields: Partial<DependencyEdge> = {},
): DependencyEdge {
	return {
		id: `edge_${source}_${target}`,
		kind: "imports",
		sourceFileId: `file_${source}`,
		target: { kind: "file", fileId: `file_${target}` },
		status: "resolved",
		producer: { id: "typescript", version: "0.1.0" },
		anchors: [],
		...fields,
	};
}

/** A change provider that returns the entries it was given, and identifies a file by its path. */
export function changeProvider(
	entries: Array<ChangedPath>,
	identities: Record<string, Pick<FileChange, "fileId" | "ownerIds">>,
): ChangeProvider & { asked: Array<{ revision: string; path: string }> } {
	const asked: Array<{ revision: string; path: string }> = [];
	return {
		asked,
		changes: async () => entries,
		identify: async (revision, path) => {
			asked.push({ revision, path });
			const identity = identities[path];
			if (identity === undefined) {
				throw new Error(`No identity for ${path}.`);
			}
			return identity;
		},
	};
}

/** A source provider over texts by blob ID. A blob it wasn't given has no text. */
export function sourceProvider(texts: Record<string, string>): SourceProvider {
	return { text: async (blob) => texts[blob] };
}

const scopeKey = ({ reviewId, reviewerId, comparisonId }: MarkScope): string =>
	JSON.stringify([reviewId, reviewerId, comparisonId]);

/**
 * A mark store in memory. Its transactions run one at a time, and one that throws writes nothing.
 */
export function markStore(): MarkStore & { marks(scope: MarkScope): Array<ReviewMark> } {
	const scopes = new Map<string, Map<string, ReviewMark>>();
	let last: Promise<unknown> = Promise.resolve();
	return {
		marks: (scope) => [...(scopes.get(scopeKey(scope))?.values() ?? [])],
		transaction(scope, work) {
			const run = async () => {
				const key = scopeKey(scope);
				const draft = new Map(scopes.get(key));
				const result = await work({
					list: async () => [...draft.values()],
					put: async (marks) => {
						for (const mark of marks) {
							draft.set(mark.fileId, mark);
						}
					},
				});
				scopes.set(key, draft);
				return result;
			};
			const next = last.then(run, run);
			last = next.catch(() => undefined);
			return next;
		},
	};
}
