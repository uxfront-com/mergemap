import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { readSnapshotManifest, validate } from "../packages/contracts/src/index";
import type {
	Anchor,
	BehaviorChange,
	CheckRun,
	Commit,
	Evidence,
	FileChange,
	FilePatch,
	Pattern,
	RecordName,
	Records,
	ReviewMark,
	ReviewPath,
	SnapshotManifest,
} from "../packages/contracts/src/index";
import { references } from "../packages/contracts/src/schemas";
import type { Json } from "../packages/contracts/src/test-support";
import {
	contextDigest,
	manifestDigest,
	patchDigest,
	splitLines,
} from "../packages/review/src/digest";
import { changedLinesOf, filePatch } from "../packages/review/src/patch";
import { credentialShapes } from "./boundary";
import { commitProblems } from "./commits";
import type { CommitChange } from "./commits";
import { gitBlobId, patternId } from "./fixtures/digest";
import { project } from "./fixtures/project";

/** One thing wrong under `fixtures/`, and the file it is in. */
export interface Problem {
	file: string;
	detail: string;
}

/** The public pull requests the two scale cases stand for: the only ones the guide names. */
const publicPullRequests = new Set([
	"https://github.com/n8n-io/n8n/pull/46420",
	"https://github.com/uxfront-com/unframework/pull/415",
]);
/** The host reserved for examples, which is the only one a document may name. */
const exampleHost = "https://example.com/";
const readme = "fixtures/README.md";
const manifestName = "snapshot-manifest.json";
const expectedName = "expected.json";
/** Where a fixture holds a file's text on each side. */
const sourceFolders = { base: "source/base/", head: "source/head/" } as const;
type SourceSide = keyof typeof sourceFolders;
/** Where it holds a text that only a commit in between has, by that commit's comparison. */
const commitSources = /^source\/commit\/([^/]+)\/(.+)$/;
/** Where the cases that a language adapter has to pass are. `tests/conformance.ts` reads them. */
export const languagesFolder = "fixtures/languages";
/** A file of one of those cases, by its path from there. */
const languageCaseFile =
	/^[^/]+\/[^/]+\/(?:expected\.json|source\/(?:(?:base|head)\/.+|index\/[^/]+\.json))$/;

const url = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>)\]]+/gi;
const emailAddress = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

const isRecord = (name: string): name is RecordName => Object.hasOwn(references, name);

/** Every file under a folder, by its path from `root`. */
export function filesIn(root: string, folder: string): Array<string> {
	return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
		const path = `${folder}/${entry.name}`;
		return entry.isDirectory() ? filesIn(root, path) : [path];
	});
}

/** A credential, an address or an e-mail address a public fixture has no reason to hold. */
function textProblems(file: string, text: string): Array<Problem> {
	const details = credentialShapes.some((shape) => shape.test(text)) ? ["holds a credential"] : [];
	for (const [address] of text.matchAll(url)) {
		const isAllowed =
			file === readme ? publicPullRequests.has(address) : address.startsWith(exampleHost);
		if (!isAllowed) {
			details.push(
				`names ${address}, and a fixture names only the two public pull requests and example.com`,
			);
		}
	}
	if (emailAddress.test(text)) {
		details.push("holds an e-mail address");
	}
	return details.map((detail) => ({ file, detail }));
}

/** A fixture's files, by what each one is. */
interface CaseFiles {
	folder: string;
	documents: Array<{ file: string; record: RecordName }>;
	expected: string | undefined;
	sources: Array<{ file: string; side: SourceSide; path: string }>;
	commitSources: Array<{ file: string; comparisonId: string; path: string }>;
}

/** Sorts each file into its fixture by the layout rule, and reports the ones the rule has no place for. */
function layout(allFiles: Array<string>) {
	const problems: Array<Problem> = [];
	const files: Array<string> = [];
	for (const file of allFiles) {
		if (!file.startsWith(`${languagesFolder}/`)) {
			files.push(file);
		} else if (!languageCaseFile.test(file.slice(languagesFolder.length + 1))) {
			problems.push({
				file,
				detail: `is in no case: a case is ${languagesFolder}/<language>/<case>/, with an ${expectedName}, a source/head/ and maybe a source/base/ and a source/index/`,
			});
		}
	}
	const cases = new Map<string, CaseFiles>();
	for (const file of files) {
		if (file.endsWith(`/${manifestName}`)) {
			const folder = file.slice(0, -manifestName.length);
			cases.set(folder, {
				folder,
				documents: [],
				expected: undefined,
				sources: [],
				commitSources: [],
			});
		}
	}
	for (const file of files) {
		if (file === readme) {
			continue;
		}
		const fixture = [...cases.values()].find(({ folder }) => file.startsWith(folder));
		if (fixture === undefined) {
			problems.push({
				file,
				detail: `is in no fixture: a fixture is a folder with a ${manifestName}`,
			});
			continue;
		}
		const path = file.slice(fixture.folder.length);
		const parts = path.split("/");
		const record = parts.length === 1 ? path.slice(0, -".json".length) : (parts[0] ?? "");
		const side = (["base", "head"] as const).find((at) => path.startsWith(sourceFolders[at]));
		const [, comparisonId, commitPath] = commitSources.exec(path) ?? [];
		if (path === manifestName) {
			continue;
		}
		if (comparisonId !== undefined && commitPath !== undefined) {
			fixture.commitSources.push({ file, comparisonId, path: commitPath });
		} else if (side !== undefined) {
			fixture.sources.push({ file, side, path: path.slice(sourceFolders[side].length) });
		} else if (!path.endsWith(".json")) {
			problems.push({ file, detail: "is a kind of file no fixture has" });
		} else if (path === expectedName) {
			fixture.expected = file;
		} else if (parts.length <= 2 && isRecord(record)) {
			fixture.documents.push({ file, record });
		} else {
			problems.push({
				file,
				detail: "matches no record of the contract by its folder or its name",
			});
		}
	}
	return { cases: [...cases.values()], problems };
}

/** One fixture's documents, each beside the file it was read from. */
interface Read {
	manifest: SnapshotManifest;
	manifestFile: string;
	evidence: Array<[file: string, document: Evidence]>;
	behaviorChanges: Array<[file: string, document: BehaviorChange]>;
	patterns: Array<[file: string, document: Pattern]>;
	paths: Array<[file: string, document: ReviewPath]>;
	marks: Array<[file: string, document: ReviewMark]>;
	commits: Array<[file: string, document: Commit]>;
	commitManifests: Array<[file: string, document: SnapshotManifest]>;
	checks: Array<[file: string, document: CheckRun]>;
}

/** A file's JSON, or nothing when it isn't JSON, which no schema accepts. */
function readJson(root: string, file: string): Json | undefined {
	try {
		return JSON.parse(readFileSync(join(root, file), "utf8"));
	} catch {
		return undefined;
	}
}

/** A fixture's documents of one record, and what the record's schema refuses in the others. */
function readRecord<N extends RecordName>(root: string, fixture: CaseFiles, record: N) {
	const documents: Array<[file: string, document: Records[N]]> = [];
	const problems: Array<Problem> = [];
	for (const { file } of fixture.documents.filter((document) => document.record === record)) {
		const result = validate(record, readJson(root, file));
		if (result.ok) {
			documents.push([file, result.value]);
		} else {
			problems.push(
				...result.issues.map(({ path, message }) => ({
					file,
					detail: `isn't a valid ${record}: ${path || "the document"} ${message}`,
				})),
			);
		}
	}
	return { documents, problems };
}

/** Reads a fixture's documents through the contract, or says which ones the contract refuses. */
function read(root: string, fixture: CaseFiles): Read | Array<Problem> {
	const manifestFile = `${fixture.folder}${manifestName}`;
	const records = Object.keys(references).filter(isRecord);
	const problems = records.flatMap((record) => readRecord(root, fixture, record).problems);
	let manifest: SnapshotManifest;
	try {
		manifest = readSnapshotManifest(readJson(root, manifestFile));
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		return [{ file: manifestFile, detail }, ...problems];
	}
	if (problems.length > 0) {
		return problems;
	}
	return {
		manifest,
		manifestFile,
		evidence: readRecord(root, fixture, "evidence").documents,
		behaviorChanges: readRecord(root, fixture, "behavior-change").documents,
		patterns: readRecord(root, fixture, "pattern").documents,
		paths: readRecord(root, fixture, "review-path").documents,
		marks: readRecord(root, fixture, "review-mark").documents,
		commits: readRecord(root, fixture, "commit").documents,
		commitManifests: readRecord(root, fixture, "snapshot-manifest").documents,
		checks: readRecord(root, fixture, "check-run").documents,
	};
}

/** The values that come up more than once. */
function repeated(values: Array<string>): Array<string> {
	return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}

/** What a fixture's files are, as its anchors and its sources need them. */
interface FileIndex {
	/** Each file's blob on each side, by file ID. */
	blobs: Map<string, { old: string | null; new: string | null }>;
	/** Each blob's lines, for a blob whose text the fixture holds. */
	lines: Map<string, Array<string>>;
}

function indexFiles(root: string, fixture: CaseFiles, manifest: SnapshotManifest) {
	const problems: Array<Problem> = [];
	const index: FileIndex = { blobs: new Map(), lines: new Map() };
	const blobsAt = {
		base: new Map<string, string | null>(),
		head: new Map<string, string | null>(),
	};
	for (const file of manifest.files) {
		index.blobs.set(file.fileId, { old: file.oldBlob, new: file.newBlob });
		if (file.oldPath !== null) {
			blobsAt.base.set(file.oldPath, file.oldBlob);
		}
		if (file.newPath !== null) {
			blobsAt.head.set(file.newPath, file.newBlob);
		}
	}
	for (const file of manifest.unchangedFiles) {
		index.blobs.set(file.fileId, { old: file.blob, new: file.blob });
		// Its text is the same on both sides, and has one place: the head.
		blobsAt.head.set(file.path, file.blob);
	}
	for (const { file, side, path } of fixture.sources) {
		const bytes = readFileSync(join(root, file));
		const blob = blobsAt[side].get(path);
		if (blob === undefined || blob === null) {
			problems.push({ file, detail: `is the text of no file the manifest has at the ${side}` });
		} else if (gitBlobId(bytes) === blob) {
			index.lines.set(blob, splitLines(bytes.toString("utf8")));
		} else {
			problems.push({
				file,
				detail: `isn't its file's blob: the manifest has ${blob}, and this text is ${gitBlobId(bytes)}`,
			});
		}
	}
	return { index, problems };
}

/** What is wrong with one anchor: a reference, its blob, its range or its context digest. */
async function anchorProblem(
	anchor: Anchor,
	comparisonId: string,
	index: FileIndex,
): Promise<string | undefined> {
	const blobs = index.blobs.get(anchor.fileId);
	const { target } = anchor;
	if (anchor.comparisonId !== comparisonId) {
		return `has an anchor on comparison ${anchor.comparisonId}, and the fixture's is ${comparisonId}`;
	}
	if (blobs === undefined) {
		return `has an anchor on ${anchor.fileId}, which is no file of the manifest`;
	}
	if (target.kind === "file") {
		return anchor.blob === blobs.old || anchor.blob === blobs.new
			? undefined
			: `has an anchor on ${anchor.fileId} at blob ${anchor.blob}, which the file has on neither side`;
	}
	const range = `${anchor.fileId}:${target.startLine}-${target.endLine}`;
	if (anchor.blob !== blobs[target.side]) {
		return `has an anchor at ${range} on blob ${anchor.blob}, and the file's ${target.side} blob is ${blobs[target.side]}`;
	}
	if (target.endLine < target.startLine) {
		return `has an anchor at ${range}, which ends before it starts`;
	}
	const lines = index.lines.get(anchor.blob);
	if (lines === undefined || target.endLine > lines.length) {
		return `has an anchor at ${range}, and the fixture has no source text for those lines`;
	}
	return target.contextDigest === (await contextDigest(lines, target.startLine, target.endLine))
		? undefined
		: `has an anchor at ${range} whose context digest isn't the one its blob gives for those lines`;
}

/** What is wrong with a changed file's patch digest or its line totals. */
async function changeProblems(file: FileChange, patch: FilePatch): Promise<Array<string>> {
	const details: Array<string> = [];
	if (file.patchDigest !== (await patchDigest(file))) {
		details.push(`gives ${file.fileId} a patch digest that isn't the one its change gives`);
	}
	if (!isDeepStrictEqual(file.changedLines, changedLinesOf(patch))) {
		details.push(`gives ${file.fileId} line totals that aren't the ones its text gives`);
	}
	return details;
}

/** The numbers of the lines a patch adds. */
function addedLines({ content }: FilePatch): Set<number> {
	const added = new Set<number>();
	for (const { newStart, lines } of content.kind === "hunks" ? content.hunks : []) {
		lines
			.filter(({ kind }) => kind !== "removed")
			.forEach(({ kind }, index) => {
				if (kind === "added") {
					added.add(newStart + index);
				}
			});
	}
	return added;
}

/** A finding's anchor on the new side of a changed file, at a line the change doesn't add. */
function findingProblem(
	{ fileId, target }: Anchor,
	patches: Map<string, FilePatch>,
): string | undefined {
	const patch = patches.get(fileId);
	if (patch === undefined || target.kind === "file" || target.side === "old") {
		return undefined;
	}
	const added = addedLines(patch);
	for (let line = target.startLine; line <= target.endLine; line += 1) {
		if (!added.has(line)) {
			return `is a finding at ${fileId}:${line}, which isn't a line the change adds`;
		}
	}
	return undefined;
}

/** The IDs and paths of a manifest that repeat, or that lead nowhere. */
function manifestProblems(
	manifest: SnapshotManifest,
	index: FileIndex,
	evidenceIds: Set<string>,
): Array<string> {
	const details: Array<string> = [];
	const systemIds = new Set(manifest.systems.map(({ id }) => id));
	const subsystemIds = new Set(manifest.subsystems.map(({ id }) => id));
	const files = [
		...manifest.files.map((file) => ({ ...file, path: file.newPath ?? file.oldPath ?? "" })),
		...manifest.unchangedFiles,
	];
	for (const fileId of repeated(files.map((file) => file.fileId))) {
		details.push(`has the file ID ${fileId} more than once`);
	}
	for (const path of repeated(files.map((file) => file.path))) {
		details.push(`has the path ${path} more than once`);
	}
	for (const { id, systemId } of manifest.subsystems) {
		if (!systemIds.has(systemId)) {
			details.push(`puts ${id} in ${systemId}, which is no system`);
		}
	}
	for (const { fileId, ownerIds } of files) {
		for (const ownerId of ownerIds.filter((id) => !subsystemIds.has(id))) {
			details.push(`gives ${fileId} the owner ${ownerId}, which is no subsystem`);
		}
	}
	for (const { id, sourceFileId, target } of manifest.edges) {
		const ends = [sourceFileId, ...(target.kind === "file" ? [target.fileId] : [])];
		for (const fileId of ends.filter((end) => !index.blobs.has(end))) {
			details.push(`has the edge ${id} on ${fileId}, which is no file of the manifest`);
		}
	}
	for (const id of manifest.evidenceIds.filter((listed) => !evidenceIds.has(listed))) {
		details.push(`lists the evidence ${id}, and no document gives it`);
	}
	return details;
}

/** What is wrong with a pattern: its comparison, its candidates, its digest or its ID. */
async function patternProblems(
	pattern: Pattern,
	comparisonId: string,
	patchDigests: Map<string, string>,
): Promise<Array<string>> {
	const { ruleId, ruleVersion, manifestDigest: found } = pattern;
	const details: Array<string> = [];
	const tried = [...pattern.matches, ...pattern.exceptions].map(({ fileId }) => fileId);
	const candidates = pattern.candidates.flatMap((fileId) => {
		const patchDigest = patchDigests.get(fileId);
		return patchDigest === undefined ? [] : [{ fileId, patchDigest }];
	});
	if (pattern.comparisonId !== comparisonId) {
		details.push(`is on comparison ${pattern.comparisonId}, and the fixture's is ${comparisonId}`);
	}
	if (candidates.length < pattern.candidates.length) {
		details.push("has a candidate that is no changed file of the manifest");
	} else if (
		found !== (await manifestDigest(ruleId, ruleVersion, pattern.comparisonId, candidates))
	) {
		details.push("has a manifest digest that isn't the one its candidates give");
	}
	if (!isDeepStrictEqual([...tried].sort(), [...pattern.candidates].sort())) {
		details.push("has candidates that aren't its matches and its exceptions, each once");
	}
	if (pattern.id !== patternId(pattern.comparisonId, ruleId)) {
		details.push(`has the ID ${pattern.id}, which isn't its comparison and its rule`);
	}
	return details;
}

/** What is wrong with a review path's references, apart from its anchors. */
function pathProblems(path: ReviewPath, edgeIds: Set<string>): Array<string> {
	return [
		...path.stops
			.filter(({ fileId, anchor }) => anchor.fileId !== fileId)
			.map(({ fileId, anchor }) => `stops at ${fileId} with an anchor on ${anchor.fileId}`),
		...path.edgeIds
			.filter((id) => !edgeIds.has(id))
			.map((id) => `follows ${id}, which is no edge of the manifest`),
	];
}

/** What is wrong with a review mark: its comparison, its file or its patch digest. */
function markProblems(
	mark: ReviewMark,
	comparisonId: string,
	patchDigests: Map<string, string>,
): Array<string> {
	const details: Array<string> = [];
	if (mark.comparisonId !== comparisonId) {
		details.push(`is on comparison ${mark.comparisonId}, and the fixture's is ${comparisonId}`);
	}
	if (!patchDigests.has(mark.fileId)) {
		details.push(`marks ${mark.fileId}, which is no changed file of the manifest`);
	} else if (mark.patchDigest !== patchDigests.get(mark.fileId)) {
		details.push("has a patch digest that isn't its file's");
	}
	return details;
}

/** What is wrong with a fixture's commits: their manifests, their texts and how they join up. */
async function commitsProblems(
	root: string,
	fixture: CaseFiles,
	{ manifest, manifestFile, commits, commitManifests }: Read,
	{ lines }: FileIndex,
): Promise<Array<Problem>> {
	const problems: Array<Problem> = [];
	const report = (file: string, details: Array<string>): void => {
		problems.push(...details.map((detail) => ({ file, detail })));
	};
	const manifests = new Map(commitManifests.map(([, own]) => [own.comparison.id, own]));
	// Every text first, since a commit starts from a text that only the one before it has.
	const allLines = new Map(lines);
	for (const { file, comparisonId, path } of fixture.commitSources) {
		const bytes = readFileSync(join(root, file));
		const blob = gitBlobId(bytes);
		const changed = manifests.get(comparisonId)?.files.find(({ newPath }) => newPath === path);
		if (changed?.newBlob !== blob) {
			report(file, [`isn't the text ${comparisonId} leaves ${path} at`]);
		}
		allLines.set(blob, splitLines(bytes.toString("utf8")));
	}
	const changes: Array<[at: string, change: CommitChange]> = [];
	for (const [file, own] of commitManifests) {
		const { id } = own.comparison;
		const commit = commits.find(([, { comparisonId }]) => comparisonId === id)?.[1];
		if (commit?.id !== own.comparison.head) {
			report(file, ["is the manifest of no commit that ends at its head"]);
		}
		const index: FileIndex = {
			blobs: new Map([
				...own.files.map((changed): [string, { old: string | null; new: string | null }] => [
					changed.fileId,
					{ old: changed.oldBlob, new: changed.newBlob },
				]),
				...own.unchangedFiles.map(({ fileId, blob }): [string, { old: string; new: string }] => [
					fileId,
					{ old: blob, new: blob },
				]),
			]),
			lines: allLines,
		};
		report(file, manifestProblems(own, index, new Set()));
		const patches: Array<FilePatch> = [];
		for (const changed of own.files) {
			const text = async (blob: string) => allLines.get(blob)?.join("");
			const patch = await filePatch(changed, id, { text });
			patches.push(patch);
			report(file, await changeProblems(changed, patch));
		}
		for (const anchor of own.edges.flatMap(({ anchors }) => anchors)) {
			const detail = await anchorProblem(anchor, id, index);
			report(file, detail === undefined ? [] : [detail]);
		}
		if (commit !== undefined) {
			changes.push([commit.committedAt, { manifest: own, patches }]);
		}
	}
	for (const [file, { comparisonId }] of commits) {
		if (!manifests.has(comparisonId)) {
			report(file, [`is on comparison ${comparisonId}, and no manifest gives it`]);
		}
	}
	const inOrder = changes.sort(([a], [b]) => (a < b ? -1 : 1)).map(([, change]) => change);
	report(manifestFile, commitProblems(manifest, inOrder));
	return problems;
}

/** What is wrong inside one fixture whose documents the contract accepts. */
async function caseProblems(
	root: string,
	fixture: CaseFiles,
	documents: Read,
): Promise<Array<Problem>> {
	const { manifest, manifestFile, evidence, behaviorChanges, patterns, paths, marks } = documents;
	const { index, problems } = indexFiles(root, fixture, manifest);
	const report = (file: string, details: Array<string>): void => {
		problems.push(...details.map((detail) => ({ file, detail })));
	};
	problems.push(...(await commitsProblems(root, fixture, documents, index)));
	const comparisonId = manifest.comparison.id;
	const patchDigests = new Map(manifest.files.map((file) => [file.fileId, file.patchDigest]));
	const patches = new Map<string, FilePatch>();
	for (const file of manifest.files) {
		const text = async (blob: string) => index.lines.get(blob)?.join("");
		const patch = await filePatch(file, comparisonId, { text });
		patches.set(file.fileId, patch);
		report(manifestFile, await changeProblems(file, patch));
	}
	const evidenceIds = new Set(evidence.map(([, { id }]) => id));
	const entityIds = {
		system: new Set(manifest.systems.map(({ id }) => id)),
		subsystem: new Set(manifest.subsystems.map(({ id }) => id)),
		file: index.blobs,
	};

	report(manifestFile, manifestProblems(manifest, index, evidenceIds));
	const anchored: Array<[file: string, anchors: Array<Anchor>]> = [
		...manifest.edges.map(({ anchors }): [string, Array<Anchor>] => [manifestFile, anchors]),
		...evidence.map(([file, { anchors }]): [string, Array<Anchor>] => [file, anchors]),
		...behaviorChanges.map(([file, { anchors }]): [string, Array<Anchor>] => [file, anchors]),
		...paths.map(([file, { stops }]): [string, Array<Anchor>] => [
			file,
			stops.map(({ anchor }) => anchor),
		]),
	];
	const findingFiles = new Set(evidence.map(([file]) => file));
	for (const [file, anchors] of anchored) {
		for (const anchor of anchors) {
			const detail =
				(await anchorProblem(anchor, comparisonId, index)) ??
				(findingFiles.has(file) ? findingProblem(anchor, patches) : undefined);
			if (detail !== undefined) {
				problems.push({ file, detail });
			}
		}
	}

	for (const [file, { id, revision }] of evidence) {
		if (!manifest.evidenceIds.includes(id)) {
			problems.push({ file, detail: "is evidence the manifest doesn't list" });
		}
		if (revision !== manifest.comparison.head) {
			problems.push({
				file,
				detail: `is on revision ${revision}, and the comparison's head is ${manifest.comparison.head}`,
			});
		}
	}
	for (const [file, change] of behaviorChanges) {
		if (!entityIds[change.entity.kind].has(change.entity.id)) {
			problems.push({
				file,
				detail: `is about ${change.entity.id}, which is no ${change.entity.kind}`,
			});
		}
		for (const id of change.evidenceIds.filter((cited) => !evidenceIds.has(cited))) {
			problems.push({ file, detail: `cites the evidence ${id}, and no document gives it` });
		}
	}
	for (const [file, pattern] of patterns) {
		report(file, await patternProblems(pattern, comparisonId, patchDigests));
	}
	const edgeIds = new Set(manifest.edges.map(({ id }) => id));
	for (const [file, path] of paths) {
		report(file, pathProblems(path, edgeIds));
	}
	for (const [file, mark] of marks) {
		report(file, markProblems(mark, comparisonId, patchDigests));
	}

	const revisions = new Set([
		manifest.comparison.head,
		...documents.commits.map(([, commit]) => commit.id),
	]);
	for (const [file, { revision, evidenceIds: cited }] of documents.checks) {
		if (!revisions.has(revision)) {
			problems.push({ file, detail: `tested ${revision}, which is no revision of the review` });
		}
		for (const id of cited.filter((supported) => !evidenceIds.has(supported))) {
			problems.push({ file, detail: `supports the evidence ${id}, and no document gives it` });
		}
	}

	const expected = project({
		manifest,
		evidence: evidence.map(([, document]) => document),
		behaviorChanges: behaviorChanges.map(([, document]) => document),
		patterns: patterns.map(([, document]) => document),
		paths: paths.map(([, document]) => document),
		marks: marks.map(([, document]) => document),
	});
	if (fixture.expected === undefined) {
		report(manifestFile, [`has no ${expectedName} beside it`]);
	} else if (!isDeepStrictEqual(readJson(root, fixture.expected), expected)) {
		problems.push({
			file: fixture.expected,
			detail: "isn't what the fixture's documents give: run `pnpm run generate`",
		});
	}
	return problems;
}

/** Everything wrong under `root/fixtures`: with a file's place, a document, a reference or a digest. */
export async function problems(root: string): Promise<Array<Problem>> {
	const files = filesIn(root, "fixtures").sort();
	const { cases, problems: misplaced } = layout(files);
	const inCases = await Promise.all(
		cases.map((fixture) => {
			const documents = read(root, fixture);
			return Array.isArray(documents) ? documents : caseProblems(root, fixture, documents);
		}),
	);
	return [
		...misplaced,
		...files.flatMap((file) => textProblems(file, readFileSync(join(root, file), "utf8"))),
		...inCases.flat(),
	];
}
