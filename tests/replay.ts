import type { Anchor, FileChange, Pattern, ReviewMark } from "../packages/contracts/src/index";
import { aggregateEdges, changedEdges, resolveOwnership } from "../packages/graph/src/index";
import type { Level, Ownership } from "../packages/graph/src/index";
import type { FixtureProvider } from "../packages/replay/src/index";
import {
	applyBatch,
	compareRevisions,
	isActive,
	matchPatterns,
	resolveAnchor,
	splitLines,
	undoBatch,
} from "../packages/review/src/index";
import type { MarkRequest, MarkScope } from "../packages/review/src/index";
import { byCodePoint } from "../packages/review/src/order";
import type { Expected, ExpectedEdge } from "./fixtures/project";
import { rules } from "./replay/rules";

/** The changed files of a recorded review, as the review logic lists them. */
export async function filesOf(provider: FixtureProvider): Promise<Array<FileChange>> {
	return (await compareRevisions(provider.review.manifest.comparison, provider)).files;
}

/** Who owns the files given, by default the changed ones only. */
export async function ownershipOf(
	provider: FixtureProvider,
	files?: Parameters<typeof resolveOwnership>[0]["files"],
): Promise<Ownership> {
	const { systems, subsystems } = provider.review.manifest;
	return resolveOwnership({ systems, subsystems, files: files ?? (await filesOf(provider)) });
}

/** The patterns the rules find in a review. A rule with no candidate in it has none to show. */
export async function patternsOf(provider: FixtureProvider): Promise<Array<Pattern>> {
	const { comparison } = provider.review.manifest;
	const patterns = await matchPatterns(comparison, await filesOf(provider), rules, provider);
	return patterns.filter((pattern) => pattern.candidates.length > 0);
}

/** An anchor as it stands on its file now. A file the review doesn't have has no lines. */
export async function resolvedIn(provider: FixtureProvider, anchor: Anchor): Promise<Anchor> {
	const side = anchor.target.kind === "lines" ? anchor.target.side : "new";
	const changed = (await filesOf(provider)).find((file) => file.fileId === anchor.fileId);
	const unchanged = provider.review.manifest.unchangedFiles.find(
		(file) => file.fileId === anchor.fileId,
	);
	const id = (side === "new" ? changed?.newBlob : changed?.oldBlob) ?? unchanged?.blob ?? "";
	return resolveAnchor(anchor, { id, lines: splitLines((await provider.text(id)) ?? "") });
}

/** The marks a provider's store holds for a scope. */
export const marksOf = (provider: FixtureProvider, scope: MarkScope): Promise<Array<ReviewMark>> =>
	provider.transaction(scope, (marks) => marks.list());

/** A reviewer's request on a recorded review, a minute after its marks were made. */
export const requestOf = (
	{ reviewId, reviewerId }: MarkScope,
	operationId: string,
): MarkRequest => ({
	reviewId,
	reviewerId,
	actorId: reviewerId,
	operationId,
	at: "2026-01-05T10:01:00Z",
});

/** The connections of a level, as `expected.json` lists them: by ends, kind and status alone. */
function rowsOf(
	manifest: Parameters<typeof changedEdges>[0],
	owners: Ownership,
	level: Level,
): Array<ExpectedEdge> {
	const rows = new Map<string, ExpectedEdge>();
	for (const edge of aggregateEdges(changedEdges(manifest), owners, level).edges) {
		const { source, target, kind, status } = edge;
		const key = [source.id, target.id, kind, status].join(" ");
		const row = rows.get(key) ?? {
			sourceId: source.id,
			targetId: target.id,
			kind,
			status,
			fileEdgeIds: [],
		};
		row.fileEdgeIds = [...row.fileEdgeIds, ...edge.pairs.map(({ edgeId }) => edgeId)].sort(
			byCodePoint,
		);
		rows.set(key, row);
	}
	return [...rows.values()];
}

async function anchorsOf(provider: FixtureProvider): Promise<Expected["anchors"]> {
	const { manifest, evidence, behaviorChanges } = provider.review;
	const records = [
		...evidence.map((document) => ({ record: "evidence" as const, ...document })),
		...behaviorChanges.map((document) => ({ record: "behavior-change" as const, ...document })),
		...manifest.edges.map((edge) => ({ record: "edge" as const, ...edge })),
	];
	const rows: Expected["anchors"] = [];
	for (const { record, id, anchors } of records) {
		for (const anchor of anchors) {
			const { fileId, state, target } = await resolvedIn(provider, anchor);
			if (state === "current" && target.kind === "lines") {
				const { side, startLine, endLine } = target;
				rows.push({ record, id, fileId, side, startLine, endLine });
			}
		}
	}
	return rows.sort(
		(a, b) =>
			byCodePoint(a.id, b.id) || byCodePoint(a.record, b.record) || a.startLine - b.startLine,
	);
}

/** Runs the batch over the first pattern that holds a file marked by hand, and then its undo. */
async function batchOf(
	provider: FixtureProvider,
	patterns: Array<Pattern>,
): Promise<Expected["batch"]> {
	const [scope] = provider.review.marks;
	if (scope === undefined) {
		return null;
	}
	const byHand = (await marksOf(provider, scope))
		.filter((mark) => isActive(mark) && mark.batchId === undefined)
		.map((mark) => mark.fileId);
	for (const pattern of patterns) {
		const group = new Set(pattern.matches.map((match) => match.fileId));
		const manualMarkFileIds = byHand.filter((fileId) => group.has(fileId)).sort(byCodePoint);
		if (manualMarkFileIds.length === 0) {
			continue;
		}
		const activeInGroup = async (): Promise<Array<string>> =>
			(await marksOf(provider, scope))
				.filter((mark) => isActive(mark) && group.has(mark.fileId))
				.map((mark) => mark.fileId)
				.sort(byCodePoint);
		const batchId = "batch_replay";
		const { comparisonId, manifestDigest } = pattern;
		const files = await filesOf(provider);
		const batch = await applyBatch(
			{ ...requestOf(scope, "op_replay_batch"), batchId, manifestDigest },
			{ pattern, files },
			provider,
		);
		if (!batch.ok) {
			throw new Error(`The batch over ${pattern.id} was refused: ${batch.reason}.`);
		}
		const activeAfterBatch = (await activeInGroup()).length;
		await undoBatch({ ...requestOf(scope, "op_replay_undo"), batchId, comparisonId }, provider);
		return {
			patternId: pattern.id,
			manualMarkFileIds,
			insertedFileIds: batch.inserted.map((mark) => mark.fileId),
			activeAfterBatch,
			activeAfterUndoFileIds: await activeInGroup(),
		};
	}
	return null;
}

/**
 * What the review logic computes from a recorded review, in the shape of its `expected.json`.
 * It writes to the provider's marks, so each replay takes a provider just opened.
 */
export async function replay(provider: FixtureProvider): Promise<Expected> {
	const { manifest, evidence } = provider.review;
	const files = await filesOf(provider);
	const touched = Object.values((await ownershipOf(provider)).totals.bySubsystem);
	const owners = await ownershipOf(provider, [...files, ...manifest.unchangedFiles]);
	const findings = evidence
		.filter(({ id }) => manifest.evidenceIds.includes(id))
		.map(({ id, kind }) => ({ evidenceId: id, kind }))
		.sort((a, b) => byCodePoint(a.evidenceId, b.evidenceId));
	const patterns = await patternsOf(provider);
	return {
		counts: {
			systems: manifest.systems.length,
			subsystems: manifest.subsystems.length,
			touchedSubsystems: touched.filter((count) => count > 0).length,
			files: files.length,
			unchangedFiles: manifest.unchangedFiles.length,
			findings: findings.length,
		},
		findings,
		edges: {
			subsystem: rowsOf(manifest, owners, "subsystem"),
			system: rowsOf(manifest, owners, "system"),
		},
		anchors: await anchorsOf(provider),
		patterns: patterns.map(({ id, matches, exceptions }) => ({
			patternId: id,
			matches: matches.length,
			occurrences: matches.reduce((sum, match) => sum + match.occurrences, 0),
			exceptionFileIds: exceptions.map((exception) => exception.fileId),
		})),
		batch: await batchOf(provider, patterns),
	};
}
