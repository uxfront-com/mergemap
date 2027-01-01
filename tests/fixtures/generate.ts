import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { format } from "oxfmt";

import config from "../../oxfmt.config";
import version from "../../packages/contracts/schemas/version.json" with { type: "json" };
import type {
	Anchor,
	BehaviorChange,
	CheckRun,
	Commit,
	Comparison,
	Coverage,
	DependencyEdge,
	Evidence,
	FileChange,
	Pattern,
	PullRequest,
	ReviewMark,
	SnapshotManifest,
	UnchangedFile,
} from "../../packages/contracts/src/index";
import {
	behaviorDigest,
	contextDigest,
	manifestDigest,
	patchDigest,
	patternId,
	splitLines,
} from "../../packages/review/src/digest";
import { byCodePoint } from "../../packages/review/src/order";
import { changedLinesOf, filePatch } from "../../packages/review/src/patch";
import { traceOrder } from "../../packages/review/src/trace";
import { anchors } from "./anchors";
import type { Case, CaseChange, CaseCommit, CaseLine } from "./case";
import { gitBlobId, standInObjectId } from "./digest";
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

/** Everything a case gives: what `project` reads, and what the provider says of the pull request. */
interface CaseDocuments extends Documents {
	pullRequest: PullRequest;
	commits: Array<Commit>;
	commitManifests: Array<SnapshotManifest>;
	checks: Array<CheckRun>;
}

/** A file's blob on each side of one comparison. An added file has no old one. */
interface Blobs {
	oldBlob: string | null;
	newBlob: string;
}

/** One case's contract documents, with each blob, digest and anchor filled in. */
async function documentsOf(root: string, fixture: Case): Promise<CaseDocuments> {
	const label = (...parts: Array<string>): string => [fixture.folder, ...parts].join(":");
	const paths = new Map(
		[...fixture.files, ...fixture.unchangedFiles].map(({ fileId, path }) => [fileId, path]),
	);

	const texts = new Map(fixture.files.map((file) => [file.fileId, textOf(file)]));

	/** A file's text in a folder of the fixture's sources, for a file that has one there. */
	function writtenIn(folder: string, fileId: string): Buffer | undefined {
		const path = join(root, "fixtures", fixture.folder, "source", folder, paths.get(fileId) ?? "");
		return paths.has(fileId) && existsSync(path) ? readFileSync(path) : undefined;
	}

	/** A file's text on one side, for a file whose text the fixture holds. */
	function sourceOf(fileId: string, side: "base" | "head"): Buffer | undefined {
		const text = texts.get(fileId);
		return text === undefined ? writtenIn(side, fileId) : Buffer.from(text[side]);
	}

	/** The text of each blob the fixture holds one for. */
	const textOfBlob = new Map<string, string>();
	function blobOf(fileId: string, side: "base" | "head"): string {
		const source = sourceOf(fileId, side);
		if (source === undefined) {
			return standInObjectId(label(fileId, side === "base" ? "old" : "new"));
		}
		return blobWith(source);
	}
	function blobWith(source: Buffer): string {
		const blob = gitBlobId(source);
		textOfBlob.set(blob, source.toString("utf8"));
		return blob;
	}

	/** An anchor on a line of a file's blob, which is the head's in the whole pull request. */
	async function anchorAt(
		{ fileId, line }: CaseLine,
		comparisonId = fixture.comparisonId,
		blob = blobOf(fileId, "head"),
	): Promise<Anchor> {
		const text = textOfBlob.get(blob);
		const folder = blob === blobOf(fileId, "head") ? "head" : `commit/${comparisonId}`;
		const file = `fixtures/${fixture.folder}/source/${folder}/${paths.get(fileId)}`;
		if (text === undefined) {
			throw new Error(`${file} isn't there.`);
		}
		const lines = splitLines(text);
		if (line < 1 || line > lines.length) {
			throw new Error(`${file} has ${lines.length} lines, and an anchor is at line ${line}.`);
		}
		return {
			comparisonId,
			fileId,
			blob,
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
	async function changeOf(
		{ fileId, path, ownerId }: CaseChange,
		comparisonId: string,
		{ oldBlob, newBlob }: Blobs,
	): Promise<FileChange> {
		const added = oldBlob === null;
		const sides = {
			oldPath: added ? null : path,
			newPath: path,
			oldBlob,
			newBlob,
			oldMode: added ? null : fileMode,
			newMode: fileMode,
		};
		const file: FileChange = {
			fileId,
			...sides,
			status: added ? "added" : "modified",
			patch: "complete",
			patchDigest: await patchDigest(sides),
			ownerIds: [ownerId],
			coverage: "complete",
		};
		const changedLines = changedLinesOf(
			await filePatch(file, comparisonId, { text: async (blob) => textOfBlob.get(blob) }),
		);
		return changedLines === undefined ? file : { ...file, changedLines };
	}
	const files = await Promise.all(
		fixture.files.map((file) =>
			changeOf(file, fixture.comparisonId, {
				oldBlob: file.status === "added" ? null : blobOf(file.fileId, "base"),
				newBlob: blobOf(file.fileId, "head"),
			}),
		),
	);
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

	const edgeOf = async (
		{ id, kind, sourceFileId, targetFileId, line }: Case["edges"][number],
		...on: [comparisonId?: string, blob?: string]
	): Promise<DependencyEdge> => ({
		id,
		kind,
		sourceFileId,
		target: { kind: "file", fileId: targetFileId },
		status: "resolved",
		producer: fixture.analyzer,
		anchors: line === undefined ? [] : [await anchorAt({ fileId: sourceFileId, line }, ...on)],
	});
	const edges = await Promise.all(fixture.edges.map((edge) => edgeOf(edge)));
	const manifestWith = (
		found: Pick<
			SnapshotManifest,
			"snapshotId" | "comparison" | "files" | "unchangedFiles" | "edges" | "evidenceIds"
		>,
	): SnapshotManifest => ({
		schemaVersion: version.version,
		snapshotId: found.snapshotId,
		comparison: found.comparison,
		analyzers: [fixture.analyzer],
		systems: fixture.systems,
		subsystems: fixture.subsystems,
		files: found.files,
		unchangedFiles: found.unchangedFiles,
		edges: found.edges,
		coverage: [rootCoverage],
		evidenceIds: found.evidenceIds,
		patternSearch: "complete",
	});

	const caseCommits = fixture.commits ?? [];
	/** A commit's revision. The last commit is the pull request's head. */
	const revisionOf = (comparisonId: string): string =>
		comparisonId === caseCommits.at(-1)?.comparisonId
			? comparison.head
			: standInObjectId(label(comparisonId));
	/** Each file's blob after the commits so far. A file that isn't there yet has none. */
	const current = new Map<string, string | null>([
		...fixture.files.map((file): [string, string | null] => [
			file.fileId,
			file.status === "added" ? null : blobOf(file.fileId, "base"),
		]),
		...unchangedFiles.map(({ fileId, blob }): [string, string] => [fileId, blob]),
	]);
	/** The blob a commit leaves a file at: the head's, unless a later commit changes the file too. */
	function blobAfter({ comparisonId }: CaseCommit, place: number, fileId: string): string {
		if (!caseCommits.slice(place + 1).some(({ fileIds }) => fileIds.includes(fileId))) {
			return blobOf(fileId, "head");
		}
		const folder = `commit/${comparisonId}`;
		const source = writtenIn(folder, fileId);
		if (source === undefined) {
			throw new Error(`${fixture.folder} has no text of ${paths.get(fileId)} in source/${folder}.`);
		}
		return blobWith(source);
	}
	/** One commit's own manifest: every owner, its files, and what those files use. */
	async function commitManifest(commit: CaseCommit, place: number): Promise<SnapshotManifest> {
		const { comparisonId, fileIds } = commit;
		const parentId = caseCommits[place - 1]?.comparisonId;
		const parent = parentId === undefined ? comparison.base : revisionOf(parentId);
		const changes = fixture.files
			.filter(({ fileId }) => fileIds.includes(fileId))
			.map((file) => ({
				file,
				blobs: {
					oldBlob: current.get(file.fileId) ?? null,
					newBlob: blobAfter(commit, place, file.fileId),
				},
			}));
		for (const { file, blobs } of changes) {
			current.set(file.fileId, blobs.newBlob);
		}
		const used = fixture.edges.filter(({ sourceFileId }) => fileIds.includes(sourceFileId));
		const usedIds = new Set(used.map(({ targetFileId }) => targetFileId));
		return manifestWith({
			snapshotId: `${fixture.snapshotId}_${place + 1}`,
			comparison: {
				...comparison,
				id: comparisonId,
				targetTip: parent,
				base: parent,
				head: revisionOf(comparisonId),
				method: "explicit",
			},
			files: await Promise.all(
				changes.map(({ file, blobs }) => changeOf(file, comparisonId, blobs)),
			),
			unchangedFiles: [...fixture.files, ...fixture.unchangedFiles].flatMap(
				({ fileId, path, ownerId }) =>
					usedIds.has(fileId) && !fileIds.includes(fileId)
						? [{ fileId, path, blob: blobNow(fileId), ownerIds: [ownerId] }]
						: [],
			),
			edges: await Promise.all(
				used.map((edge) => edgeOf(edge, comparisonId, blobNow(edge.sourceFileId))),
			),
			evidenceIds: [],
		});
	}
	function blobNow(fileId: string): string {
		const blob = current.get(fileId);
		if (blob === undefined || blob === null) {
			throw new Error(`${fixture.folder} has a commit that uses ${fileId} before it's there.`);
		}
		return blob;
	}
	// One after another, since each commit starts where the one before it ended.
	const commitManifests: Array<SnapshotManifest> = [];
	for (const [place, commit] of caseCommits.entries()) {
		commitManifests.push(await commitManifest(commit, place));
	}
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
		async ({ ruleId, ruleVersion, transformation, matches, exceptions }): Promise<Pattern> => {
			const { comparisonId } = fixture;
			const candidates = [...matches, ...exceptions].map(({ fileId }) => fileId).sort(byCodePoint);
			const about = {
				id: await patternId(comparisonId, ruleId, transformation),
				ruleId,
				ruleVersion,
				comparisonId,
			};
			return {
				...about,
				manifestDigest: await manifestDigest(
					about,
					candidates.map((fileId) => ({ fileId, patchDigest: patchDigestOf(fileId) })),
				),
				candidates,
				matches,
				exceptions,
				transformation,
			};
		},
	);

	return {
		manifest: manifestWith({
			snapshotId: fixture.snapshotId,
			comparison,
			files,
			unchangedFiles,
			edges,
			evidenceIds: fixture.evidence.map(({ id }) => id),
		}),
		pullRequest: fixture.pullRequest,
		commits: caseCommits.map(({ comparisonId, title, author, committedAt }) => ({
			id: revisionOf(comparisonId),
			comparisonId,
			title,
			author,
			committedAt,
		})),
		commitManifests,
		checks: fixture.checks.map(({ testedComparisonId, ...check }) => ({
			id: check.id,
			name: check.name,
			result: check.result,
			revision: testedComparisonId === undefined ? comparison.head : revisionOf(testedComparisonId),
			output: check.output,
			completedAt: check.completedAt,
			evidenceIds: check.evidenceIds,
		})),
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
function filesOf(documents: CaseDocuments): Array<[path: string, document: object]> {
	return [
		["snapshot-manifest.json", documents.manifest],
		["pull-request.json", documents.pullRequest],
		...documents.commitManifests.map((document): [string, object] => [
			`snapshot-manifest/${document.comparison.id}.json`,
			document,
		]),
		...documents.commits.map((document): [string, object] => [
			`commit/${document.comparisonId}.json`,
			document,
		]),
		...documents.checks.map((document): [string, object] => [
			`check-run/${document.id}.json`,
			document,
		]),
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
