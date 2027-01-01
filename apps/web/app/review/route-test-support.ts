import { files, madeUpReview } from "@mergemap/api/made-up-review";
import type { MadeUpReview } from "@mergemap/api/made-up-review";
import type { Anchor, Coverage, DependencyEdge, FileChange } from "@mergemap/contracts";
import { filePatch, patchDigest } from "@mergemap/review";

/** The files that `linkedReview` adds, by what each one is there for. */
export const linked = {
	/** Three changed files that lead to `files.changed`: at its line 1, at its line 4 and at none. */
	first: "file_first",
	second: "file_second",
	third: "file_third",
	/** A test of `files.changed` that the change leaves alone. */
	test: "file_test",
} as const;

const entries = [
	{ fileId: linked.first, name: "first", line: 1 },
	{ fileId: linked.second, name: "second", line: 4 },
	{ fileId: linked.third, name: "third", line: undefined },
];

const lineAnchor = (fileId: string, blob: string, line: number): Anchor => ({
	comparisonId: "cmp_1",
	fileId,
	blob,
	state: "current",
	target: {
		kind: "lines",
		side: "new",
		startLine: line,
		endLine: line,
		contextDigest: `sha256:${"5".repeat(64)}`,
	},
});

export const importOf = (
	id: string,
	sourceFileId: string,
	target: string,
	anchors: Array<Anchor> = [],
): DependencyEdge => ({
	id,
	kind: "imports",
	sourceFileId,
	target: { kind: "file", fileId: target },
	status: "resolved",
	producer: { id: "made-up", version: "1" },
	anchors,
});

const coverageOf = (fileId: string, reason?: string): Coverage => {
	const available = { status: "available" } as const;
	const semantics = reason === undefined ? available : ({ status: "unavailable", reason } as const);
	return {
		scope: { kind: "file", fileId },
		capabilities: {
			repository: available,
			syntax: available,
			semantics,
			framework: available,
			verification: available,
		},
	};
};

/**
 * The made-up review with links: three routes that share `files.changed` and its test. The analysis
 * isn't sure of its link to `files.lost`, which it couldn't read whole. That file and `files.binary`
 * are on no route.
 */
export async function linkedReview(): Promise<MadeUpReview> {
	const made = await madeUpReview();
	const { manifest } = made;
	const [changed] = manifest.files;
	if (!changed?.newBlob) {
		throw new Error("The made-up review has no changed file.");
	}
	const shared = { fileId: files.changed, blob: changed.newBlob };

	const added: Array<FileChange> = [];
	const edges: Array<DependencyEdge> = [];
	for (const [index, { fileId, name, line }] of entries.entries()) {
		const sides = {
			oldPath: null,
			newPath: `src/${name}.ts`,
			oldBlob: null,
			newBlob: `${index + 1}`.repeat(40),
			oldMode: null,
			newMode: "100644",
		} as const;
		const file: FileChange = {
			fileId,
			...sides,
			status: "added",
			patch: "complete",
			patchDigest: await patchDigest(sides),
			ownerIds: [],
			coverage: "complete",
		};
		made.texts[sides.newBlob] = 'import { limit } from "./changed";\nconsole.log(limit);\n';
		made.patches.push(
			await filePatch(file, manifest.comparison.id, { text: async (blob) => made.texts[blob] }),
		);
		added.push(file);
		const anchors =
			line === undefined
				? []
				: [lineAnchor(fileId, sides.newBlob, 1), lineAnchor(shared.fileId, shared.blob, line)];
		edges.push(importOf(`edge_${name}`, fileId, shared.fileId, anchors));
	}

	return {
		...made,
		manifest: {
			...manifest,
			files: [...manifest.files, ...added],
			unchangedFiles: [
				...manifest.unchangedFiles,
				{ fileId: linked.test, path: "src/changed.test.ts", blob: "7".repeat(40), ownerIds: [] },
			],
			edges: [
				...edges,
				importOf("edge_test", linked.test, files.changed),
				{ ...importOf("edge_unsure", files.changed, files.lost), status: "candidate" },
			],
			coverage: [
				...[files.changed, files.binary, ...added.map(({ fileId }) => fileId)].map((fileId) =>
					coverageOf(fileId),
				),
				coverageOf(files.lost, "The file has an error."),
			],
		},
	};
}
