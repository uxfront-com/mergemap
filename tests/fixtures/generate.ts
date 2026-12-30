import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { format } from "oxfmt";

import config from "../../oxfmt.config";
import version from "../../packages/contracts/schemas/version.json" with { type: "json" };
import type {
	Anchor,
	BehaviorChange,
	Comparison,
	Coverage,
	DependencyEdge,
	Evidence,
	FileChange,
	Pattern,
	ReviewMark,
	UnchangedFile,
} from "../../packages/contracts/src/index";
import {
	behaviorDigest,
	contextDigest,
	manifestDigest,
	patchDigest,
	splitLines,
} from "../../packages/review/src/digest";
import { byCodePoint } from "../../packages/review/src/order";
import { changedLinesOf, filePatch } from "../../packages/review/src/patch";
import { traceOrder } from "../../packages/review/src/trace";
import { anchors } from "./anchors";
import type { Case, CaseChange, CaseLine } from "./case";
import { gitBlobId, patternId, standInObjectId } from "./digest";
import { patterns } from "./patterns";
import { pr482 } from "./pr-482";
import { project } from "./project";
import type { Documents } from "./project";

const cases = [pr482, anchors, patterns];

/** When every fixture's evidence was recorded and every mark was made. */
const recordedAt = "2026-01-05T10:00:00Z";
const fileMode = "100644";
const engineVersion = "0.1.0";
const configurationVersion = "1";

const available = { status: "available" } as const;
const rootCoverage: Coverage = {
	scope: { kind: "root", path: "" },
	capabilities: {
		repository: available,
		syntax: available,
		semantics: available,
		framework: available,
		verification: available,
	},
};

/** The text a case gives for a file on both sides, when it gives one. */
const textOf = (file: CaseChange) => (file.status === "modified" ? file.text : undefined);

/** One case's contract documents, with each blob, digest and anchor filled in. */
async function documentsOf(root: string, fixture: Case): Promise<Documents> {
	const label = (...parts: Array<string>): string => [fixture.folder, ...parts].join(":");
	const paths = new Map(
		[...fixture.files, ...fixture.unchangedFiles].map(({ fileId, path }) => [fileId, path]),
	);

	const texts = new Map(fixture.files.map((file) => [file.fileId, textOf(file)]));

	/** A file's text on one side, for a file whose text the fixture holds. */
	function sourceOf(fileId: string, side: "base" | "head"): Buffer | undefined {
		const text = texts.get(fileId);
		if (text !== undefined) {
			return Buffer.from(text[side]);
		}
		const path = join(root, "fixtures", fixture.folder, "source", side, paths.get(fileId) ?? "");
		return paths.has(fileId) && existsSync(path) ? readFileSync(path) : undefined;
	}

	/** The text of each blob the fixture holds one for. */
	const textOfBlob = new Map<string, string>();
	function blobOf(fileId: string, side: "base" | "head"): string {
		const source = sourceOf(fileId, side);
		if (source === undefined) {
			return standInObjectId(label(fileId, side === "base" ? "old" : "new"));
		}
		const blob = gitBlobId(source);
		textOfBlob.set(blob, source.toString("utf8"));
		return blob;
	}

	async function anchorAt({ fileId, line }: CaseLine): Promise<Anchor> {
		const source = sourceOf(fileId, "head");
		const path = `fixtures/${fixture.folder}/source/head/${paths.get(fileId)}`;
		if (source === undefined) {
			throw new Error(`An anchor at line ${line} needs the file's text, and ${path} isn't there.`);
		}
		const lines = splitLines(source.toString("utf8"));
		if (line < 1 || line > lines.length) {
			throw new Error(`${path} has ${lines.length} lines, and an anchor is at line ${line}.`);
		}
		return {
			comparisonId: fixture.comparisonId,
			fileId,
			blob: gitBlobId(source),
			state: "current",
			target: {
				kind: "lines",
				side: "new",
				startLine: line,
				endLine: line,
				contextDigest: await contextDigest(lines, line, line),
			},
		};
	}

	const comparison: Comparison = {
		id: fixture.comparisonId,
		repositoryId: fixture.repositoryId,
		targetTip: standInObjectId(label("target")),
		base: standInObjectId(label("base")),
		head: standInObjectId(label("head")),
		method: "merge-base",
		permissions: { base: "full", head: "full" },
		engineVersion,
		configurationVersion,
		schemaVersion: version.version,
	};
	async function changeOf({ fileId, path, ownerId, status }: CaseChange): Promise<FileChange> {
		const added = status === "added";
		const sides = {
			oldPath: added ? null : path,
			newPath: path,
			oldBlob: added ? null : blobOf(fileId, "base"),
			newBlob: blobOf(fileId, "head"),
			oldMode: added ? null : fileMode,
			newMode: fileMode,
		};
		const file: FileChange = {
			fileId,
			...sides,
			status,
			patch: "complete",
			patchDigest: await patchDigest(sides),
			ownerIds: [ownerId],
			coverage: "complete",
		};
		const changedLines = changedLinesOf(
			await filePatch(file, fixture.comparisonId, { text: async (blob) => textOfBlob.get(blob) }),
		);
		return changedLines === undefined ? file : { ...file, changedLines };
	}
	const files = await Promise.all(fixture.files.map(changeOf));
	const unchangedFiles: Array<UnchangedFile> = fixture.unchangedFiles.map(
		({ fileId, path, ownerId }) => ({
			fileId,
			path,
			blob: blobOf(fileId, "head"),
			ownerIds: [ownerId],
		}),
	);
	const patchDigests = new Map(files.map(({ fileId, patchDigest }) => [fileId, patchDigest]));
	const patchDigestOf = (fileId: string): string => {
		const digest = patchDigests.get(fileId);
		if (digest === undefined) {
			throw new Error(`${fixture.folder} names ${fileId}, which isn't one of its changed files.`);
		}
		return digest;
	};

	const edges = await Promise.all(
		fixture.edges.map(
			async ({ id, kind, sourceFileId, targetFileId, line }): Promise<DependencyEdge> => ({
				id,
				kind,
				sourceFileId,
				target: { kind: "file", fileId: targetFileId },
				status: "resolved",
				producer: fixture.analyzer,
				anchors: line === undefined ? [] : [await anchorAt({ fileId: sourceFileId, line })],
			}),
		),
	);
	const evidence = fixture.evidence.map(
		async ({ id, kind, source, summary, ...at }): Promise<Evidence> => ({
			id,
			kind,
			revision: comparison.head,
			source,
			recordedAt,
			summary,
			anchors: [await anchorAt(at)],
		}),
	);
	const behaviorChanges = await Promise.all(
		fixture.behaviorChanges.map(async ({ at, ...change }): Promise<BehaviorChange> => ({
			id: change.id,
			entity: change.entity,
			sectionId: change.sectionId,
			baseText: change.baseText,
			proposedText: change.proposedText,
			origin: "authored",
			evidenceIds: change.evidenceIds,
			verification: change.verification,
			anchors: at === undefined ? [] : [await anchorAt(at)],
		})),
	);
	/** The behavior changes a reviewer sees with a file: its own and its owners'. */
	const behaviorOf = (fileId: string): Array<BehaviorChange> => {
		const ownerIds = files.find((file) => file.fileId === fileId)?.ownerIds ?? [];
		const systemIds = fixture.subsystems
			.filter(({ id }) => ownerIds.includes(id))
			.map(({ systemId }) => systemId);
		const seen = new Set([fileId, ...ownerIds, ...systemIds]);
		return behaviorChanges.filter(({ entity }) => seen.has(entity.id));
	};
	const patternDocuments = fixture.patterns.map(
		async ({ ruleId, ruleVersion, matches, exceptions }): Promise<Pattern> => {
			const { comparisonId } = fixture;
			const candidates = [...matches, ...exceptions].map(({ fileId }) => fileId).sort(byCodePoint);
			return {
				id: patternId(comparisonId, ruleId),
				ruleId,
				ruleVersion,
				comparisonId,
				manifestDigest: await manifestDigest(
					ruleId,
					ruleVersion,
					comparisonId,
					candidates.map((fileId) => ({ fileId, patchDigest: patchDigestOf(fileId) })),
				),
				candidates,
				matches,
				exceptions,
			};
		},
	);

	return {
		manifest: {
			schemaVersion: version.version,
			snapshotId: fixture.snapshotId,
			comparison,
			analyzers: [fixture.analyzer],
			systems: fixture.systems,
			subsystems: fixture.subsystems,
			files,
			unchangedFiles,
			edges,
			coverage: [rootCoverage],
			evidenceIds: fixture.evidence.map(({ id }) => id),
		},
		evidence: await Promise.all(evidence),
		behaviorChanges,
		patterns: await Promise.all(patternDocuments),
		paths: fixture.reviewPaths.map(
			({ id, question, entryPointIds, testFileIds }) =>
				traceOrder(
					{ comparisonId: fixture.comparisonId, files, edges, entryPointIds, testFileIds },
					{ id, question },
				).path,
		),
		marks: await Promise.all(
			fixture.marks.map(
				async ({ fileId, reviewerId, reviewId, operationId }): Promise<ReviewMark> => ({
					reviewerId,
					reviewId,
					comparisonId: fixture.comparisonId,
					fileId,
					patchDigest: patchDigestOf(fileId),
					contextDigest: await behaviorDigest(behaviorOf(fileId)),
					operationId,
					history: [{ kind: "marked", operationId, actorId: reviewerId, at: recordedAt }],
				}),
			),
		),
	};
}

/** Each of a case's files, by its path in the case's folder. */
function filesOf(documents: Documents): Array<[path: string, document: object]> {
	return [
		["snapshot-manifest.json", documents.manifest],
		...documents.evidence.map((document): [string, object] => [
			`evidence/${document.id}.json`,
			document,
		]),
		...documents.behaviorChanges.map((document): [string, object] => [
			`behavior-change/${document.id}.json`,
			document,
		]),
		...documents.patterns.map((document): [string, object] => [
			`pattern/${document.ruleId}.json`,
			document,
		]),
		...documents.paths.map((document): [string, object] => [
			`review-path/${document.id}.json`,
			document,
		]),
		...documents.marks.map((document): [string, object] => [
			`review-mark/${document.fileId}.json`,
			document,
		]),
		["expected.json", project(documents)],
	];
}

/**
 * Every generated file under `fixtures/`, by its path from `root`: each case's documents, its
 * `expected.json`, and the text its description gives. It reads only the hand-written text under
 * each case's `source/`.
 */
export async function generateFixtures(root: string): Promise<Map<string, string>> {
	const files = new Map<string, string>();
	for (const fixture of cases) {
		for (const [path, document] of filesOf(await documentsOf(root, fixture))) {
			const file = `fixtures/${fixture.folder}/${path}`;
			const { code, errors } = await format(file, JSON.stringify(document, null, "\t"), config);
			if (errors.length > 0) {
				throw new Error(`oxfmt can't format ${file}: ${errors[0]?.message}`);
			}
			files.set(file, code);
		}
		for (const file of fixture.files) {
			const text = textOf(file);
			if (text !== undefined) {
				files.set(`fixtures/${fixture.folder}/source/base/${file.path}`, text.base);
				files.set(`fixtures/${fixture.folder}/source/head/${file.path}`, text.head);
			}
		}
	}
	return files;
}
