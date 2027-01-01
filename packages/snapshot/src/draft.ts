import { SCHEMA_VERSION } from "@mergemap/contracts";
import type {
	AnalyzerMessage,
	BehaviorChange,
	Comparison,
	Coverage,
	CoverageMessage,
	DiagnosticMessage,
	Evidence,
	FileChange,
	SnapshotManifest,
	UnchangedFile,
} from "@mergemap/contracts";
import { SUBMODULE_MODE } from "@mergemap/git";
import type { GitRepository, PinnedRevisions } from "@mergemap/git";
import { byCodePoint } from "@mergemap/graph";
import { compareRevisions } from "@mergemap/review";
import type { SnapshotStore } from "@mergemap/sqlite";

import { compareDescriptions } from "./behavior";
import { combineCoverage } from "./coverage";
import type { SideCapabilities } from "./coverage";
import { readDescriptions } from "./descriptions";
import { assembleEdges } from "./edges";
import type { SideFile } from "./edges";
import { SnapshotError } from "./error";
import { citeStatements } from "./evidence";
import { comparisonIdOf, configurationVersionOf, fileIdOf, snapshotIdOf } from "./ids";
import { readAnswer } from "./messages";
import type { Side } from "./messages";
import { listOwners, readOwners } from "./owners";
import { assemblePatches } from "./patches";

/** What a snapshot is made of, before any analysis. */
export interface DraftRequest {
	/** The caller's own ID for the repository, the same in every clone. */
	repositoryId: string;
	revisions: PinnedRevisions;
}

/** A file on one side of the comparison. */
export interface DraftFile extends SideFile {
	side: Side;
	/** Whether a changed file's text is all here, or why it isn't. Nothing for an unchanged file. */
	patch?: FileChange["patch"];
}

/** A comparison that is read and waits for its analysis. */
export interface SnapshotDraft {
	/**
	 * Every file of both revisions: what the engine is asked about. The changed ones come first,
	 * then the others from the smallest on, since a request can be too small for every text and a
	 * file that configures many others is small. A renamed file has the ID of its new path on both
	 * sides. An unchanged submodule isn't here.
	 */
	files: Array<DraftFile>;
	/** Each behavior description that isn't used, in one sentence with its path and the reason. */
	descriptionProblems: Array<string>;
	/**
	 * Assembles the snapshot from the engine's answer and saves it with its patches, its behavior
	 * changes and its evidence. An error leaves what was saved before as it was. What the manifest
	 * has no place for comes back apart. So does `citationProblems`, a sentence for each citation of
	 * a description that gives no link, and `leftOutLinks`: how many links between unchanged files
	 * the change affects beyond those the manifest holds.
	 *
	 * @throws SnapshotError when the answer isn't whole, or points where the comparison has nothing.
	 */
	finish(
		messages: Iterable<AnalyzerMessage> | AsyncIterable<AnalyzerMessage>,
		snapshots: Pick<SnapshotStore, "save">,
	): Promise<{
		manifest: SnapshotManifest;
		behaviorChanges: Array<BehaviorChange>;
		evidence: Array<Evidence>;
		citationProblems: Array<string>;
		diagnostics: Array<DiagnosticMessage>;
		leftOutLinks: number;
	}>;
}

/** The engine's coverage as one record for each file listed, and one for each project root. */
function assembleCoverage(
	messages: Array<CoverageMessage>,
	fileIds: Array<string>,
	isKnown: (side: Side, fileId: string) => boolean,
): Array<Coverage> {
	const files = new Map<string, SideCapabilities>();
	const roots = new Map<string, SideCapabilities>();
	for (const { side, coverage } of messages) {
		const { scope, capabilities } = coverage;
		if (scope.kind === "root") {
			roots.set(scope.path, { ...roots.get(scope.path), [side]: capabilities });
		} else if (isKnown(side, scope.fileId)) {
			files.set(scope.fileId, { ...files.get(scope.fileId), [side]: capabilities });
		} else {
			throw new SnapshotError(
				"invalid-evidence",
				`The engine reports coverage of ${scope.fileId}, which the ${side} side doesn't have.`,
			);
		}
	}
	return [
		...fileIds.map((fileId) => combineCoverage({ kind: "file", fileId }, files.get(fileId) ?? {})),
		...[...roots]
			.sort(([a], [b]) => byCodePoint(a, b))
			.map(([path, sides]) => combineCoverage({ kind: "root", path }, sides)),
	];
}

/**
 * Reads a pinned comparison: its files, their IDs and their owners. Nothing of the repository
 * runs, and nothing is saved.
 *
 * @throws GitError when Git can't read a revision or a changed path.
 *
 * @example
 * const draft = await openDraft(repository, { repositoryId, revisions });
 * const { manifest } = await draft.finish(await analyze(draft.files), store.snapshots);
 */
export async function openDraft(
	repository: Pick<GitRepository, "changes" | "filesAt" | "texts" | "committedAt">,
	{ repositoryId, revisions }: DraftRequest,
): Promise<SnapshotDraft> {
	const [baseTree, headTree] = await Promise.all([
		repository.filesAt(revisions.base),
		repository.filesAt(revisions.head),
	]);
	const owners = await readOwners(repository, { base: baseTree, head: headTree });
	const { files: changes } = await compareRevisions(revisions, {
		changes: repository.changes,
		identify: async (revision, path) => {
			const { ownersOf } = revision === revisions.base ? owners.base : owners.head;
			return {
				fileId: fileIdOf(path),
				ownerIds: ownersOf(path).map((owner) => owner.subsystem.id),
			};
		},
	});

	const descriptions = await readDescriptions(
		repository,
		{
			base: { files: baseTree, owners: owners.base },
			head: { files: headTree, owners: owners.head },
		},
		new Map(
			changes.flatMap(({ status, oldPath, newPath }) =>
				status === "renamed" && oldPath !== null && newPath !== null ? [[oldPath, newPath]] : [],
			),
		),
	);
	const behavior = compareDescriptions(descriptions.base, descriptions.head);

	const changedPaths = new Set(changes.map((change) => change.newPath));
	const files: Array<DraftFile> = [
		...changes.flatMap(
			({ fileId, oldPath, oldBlob, newPath, newBlob, patch }): Array<DraftFile> => {
				const shared = { fileId, changed: true, patch };
				return [
					...(oldPath !== null && oldBlob !== null
						? [{ ...shared, side: "old" as const, path: oldPath, blob: oldBlob }]
						: []),
					...(newPath !== null && newBlob !== null
						? [{ ...shared, side: "new" as const, path: newPath, blob: newBlob }]
						: []),
				];
			},
		),
		// A file of the head that didn't change is the same file on the base.
		...headTree
			.filter(({ path, mode }) => mode !== SUBMODULE_MODE && !changedPaths.has(path))
			.sort((a, b) => a.size - b.size)
			.flatMap(({ path, blob }) => {
				const shared = { fileId: fileIdOf(path), path, blob, changed: false };
				return [
					{ ...shared, side: "old" as const },
					{ ...shared, side: "new" as const },
				];
			}),
	];
	const bySide = {
		old: new Map(files.flatMap((file) => (file.side === "old" ? [[file.fileId, file]] : []))),
		new: new Map(files.flatMap((file) => (file.side === "new" ? [[file.fileId, file]] : []))),
	};

	return {
		files,
		descriptionProblems: behavior.problems,
		async finish(messages, snapshots) {
			const answer = await readAnswer(messages);
			const { coverage, diagnostics, analyzers } = answer;
			const comparison: Comparison = {
				id: comparisonIdOf(repositoryId, revisions),
				repositoryId,
				targetTip: revisions.targetTip,
				base: revisions.base,
				head: revisions.head,
				method: revisions.method,
				// The reviewer reads their own checkout.
				permissions: { base: "full", head: "full" },
				engineVersion: analyzers[0].version,
				configurationVersion: configurationVersionOf(owners.base.blob, owners.head.blob),
				schemaVersion: SCHEMA_VERSION,
			};
			const { edges, leftOut } = await assembleEdges(
				repository,
				comparison.id,
				answer,
				(side, fileId) => bySide[side].get(fileId),
			);

			const cited = await citeStatements(
				repository,
				{
					comparisonId: comparison.id,
					head: revisions.head,
					// The time of the run would make each run another report.
					recordedAt: await repository.committedAt(revisions.head),
				},
				behavior.statements,
				{
					old: { tree: baseTree, files: [...bySide.old.values()] },
					new: { tree: headTree, files: [...bySide.new.values()] },
				},
				answer,
			);

			// An edge also has anchors in each file it goes through, like an API specification.
			const referred = new Set([
				...edges.flatMap(({ sourceFileId, target }) =>
					target.kind === "file" ? [sourceFileId, target.fileId] : [sourceFileId],
				),
				...cited.changes.flatMap(({ entity }) => (entity.kind === "file" ? [entity.id] : [])),
				...[...edges, ...cited.changes, ...cited.evidence].flatMap(({ anchors }) =>
					anchors.map(({ fileId }) => fileId),
				),
			]);
			const unchangedFiles = [...referred]
				.flatMap((fileId): Array<UnchangedFile> => {
					const file = bySide.new.get(fileId);
					return file === undefined || file.changed
						? []
						: [
								{
									fileId,
									path: file.path,
									blob: file.blob,
									ownerIds: owners.head.ownersOf(file.path).map((owner) => owner.subsystem.id),
								},
							];
				})
				.sort((a, b) => byCodePoint(a.path, b.path));

			const owning = [
				...unchangedFiles.flatMap(({ path }) => owners.head.ownersOf(path)),
				...changes.flatMap(({ oldPath, newPath }) =>
					newPath === null ? owners.base.ownersOf(oldPath ?? "") : owners.head.ownersOf(newPath),
				),
			];
			const patches = await assemblePatches(repository, comparison.id, changes);
			const manifest: SnapshotManifest = {
				schemaVersion: SCHEMA_VERSION,
				snapshotId: snapshotIdOf(comparison, analyzers),
				comparison,
				analyzers,
				...listOwners(owners.head.defined, owning),
				ownership: { base: owners.base.source, head: owners.head.source },
				files: patches.files,
				unchangedFiles,
				edges,
				coverage: assembleCoverage(
					coverage,
					[...changes, ...unchangedFiles].map((file) => file.fileId),
					(side, fileId) => bySide[side].has(fileId),
				),
				evidenceIds: cited.evidence.map(({ id }) => id),
			};
			await snapshots.save(manifest, patches.texts, cited.changes, cited.evidence);
			return {
				manifest,
				behaviorChanges: cited.changes,
				evidence: cited.evidence,
				citationProblems: cited.problems,
				diagnostics,
				leftOutLinks: leftOut,
			};
		},
	};
}
