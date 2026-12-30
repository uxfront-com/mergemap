import type {
	BehaviorChange,
	DependencyEdge,
	Evidence,
	LinesTarget,
	Pattern,
	ReviewMark,
	ReviewPath,
	SnapshotManifest,
} from "../../packages/contracts/src/index";
import { byCodePoint } from "../../packages/review/src/order";

/** One fixture's contract documents. */
export interface Documents {
	manifest: SnapshotManifest;
	evidence: Array<Evidence>;
	behaviorChanges: Array<BehaviorChange>;
	patterns: Array<Pattern>;
	paths: Array<ReviewPath>;
	marks: Array<ReviewMark>;
}

/** File edges with the same two owners, kind and status, as one edge between the owners. */
export interface ExpectedEdge {
	sourceId: string;
	targetId: string;
	kind: DependencyEdge["kind"];
	status: DependencyEdge["status"];
	fileEdgeIds: Array<string>;
}

/** What a later part must compute from a fixture's documents: the content of `expected.json`. */
export interface Expected {
	counts: {
		systems: number;
		subsystems: number;
		touchedSubsystems: number;
		files: number;
		unchangedFiles: number;
		findings: number;
	};
	findings: Array<{ evidenceId: string; kind: Evidence["kind"] }>;
	edges: { subsystem: Array<ExpectedEdge>; system: Array<ExpectedEdge> };
	anchors: Array<{
		record: "evidence" | "behavior-change" | "edge";
		id: string;
		fileId: string;
		side: LinesTarget["side"];
		startLine: number;
		endLine: number;
	}>;
	patterns: Array<{
		patternId: string;
		matches: number;
		occurrences: number;
		exceptionFileIds: Array<string>;
	}>;
	batch: null | {
		patternId: string;
		manualMarkFileIds: Array<string>;
		insertedFileIds: Array<string>;
		activeAfterBatch: number;
		activeAfterUndoFileIds: Array<string>;
	};
}

const sorted = (ids: Iterable<string>): Array<string> => [...ids].sort(byCodePoint);

/** The edges between owners, where `ownersOf` gives a file's owners at one level. */
function edgesBetween(
	edges: Array<DependencyEdge>,
	ownersOf: (fileId: string) => Array<string>,
): Array<ExpectedEdge> {
	const rows = new Map<string, ExpectedEdge>();
	for (const { id, kind, status, sourceFileId, target } of edges) {
		// An edge with no resolved target has no second owner to run to.
		const targetIds = target.kind === "file" ? ownersOf(target.fileId) : [];
		for (const sourceId of ownersOf(sourceFileId)) {
			for (const targetId of targetIds) {
				const key = JSON.stringify([sourceId, targetId, kind, status]);
				const row = rows.get(key) ?? { sourceId, targetId, kind, status, fileEdgeIds: [] };
				row.fileEdgeIds.push(id);
				rows.set(key, row);
			}
		}
	}
	return sorted(rows.keys()).map((key) => {
		const row = rows.get(key) as ExpectedEdge;
		return { ...row, fileEdgeIds: sorted(row.fileEdgeIds) };
	});
}

function anchorsOf(
	record: Expected["anchors"][number]["record"],
	documents: Array<Pick<Evidence, "id" | "anchors">>,
): Expected["anchors"] {
	return documents.flatMap(({ id, anchors }) =>
		anchors.flatMap(({ fileId, target }) =>
			target.kind === "lines"
				? [
						{
							record,
							id,
							fileId,
							side: target.side,
							startLine: target.startLine,
							endLine: target.endLine,
						},
					]
				: [],
		),
	);
}

/** Whether a mark's last event marks the file, by hand or by a batch. */
const isActive = (mark: ReviewMark): boolean => mark.history.at(-1)?.kind === "marked";

/**
 * The batch over the first pattern, by ID, whose matches hold a file marked by hand: what a
 * batch over the pattern inserts, and what its undo leaves.
 */
function batchOf(patterns: Array<Pattern>, marks: Array<ReviewMark>): Expected["batch"] {
	const active = marks.filter(isActive);
	const manual = new Set(
		active.flatMap((mark) => (mark.history.at(-1)?.batchId === undefined ? [mark.fileId] : [])),
	);
	const marked = new Set(active.map((mark) => mark.fileId));
	for (const pattern of [...patterns].sort((a, b) => byCodePoint(a.id, b.id))) {
		const matched = pattern.matches.map((match) => match.fileId);
		const manualMarkFileIds = sorted(matched.filter((fileId) => manual.has(fileId)));
		if (manualMarkFileIds.length > 0) {
			return {
				patternId: pattern.id,
				manualMarkFileIds,
				insertedFileIds: sorted(matched.filter((fileId) => !marked.has(fileId))),
				activeAfterBatch: matched.length,
				activeAfterUndoFileIds: sorted(matched.filter((fileId) => marked.has(fileId))),
			};
		}
	}
	return null;
}

/** What a fixture's documents give: the counts, the edges at both levels, the anchors and the batch. */
export function project({
	manifest,
	evidence,
	behaviorChanges,
	patterns,
	marks,
}: Documents): Expected {
	const owners = new Map(
		[...manifest.files, ...manifest.unchangedFiles].map((file) => [file.fileId, file.ownerIds]),
	);
	const systemOf = new Map(manifest.subsystems.map(({ id, systemId }) => [id, systemId]));
	const subsystemsOf = (fileId: string): Array<string> => owners.get(fileId) ?? [];
	const systemsOf = (fileId: string): Array<string> => [
		...new Set(subsystemsOf(fileId).flatMap((id) => systemOf.get(id) ?? [])),
	];
	return {
		counts: {
			systems: manifest.systems.length,
			subsystems: manifest.subsystems.length,
			touchedSubsystems: new Set(manifest.files.flatMap((file) => file.ownerIds)).size,
			files: manifest.files.length,
			unchangedFiles: manifest.unchangedFiles.length,
			findings: manifest.evidenceIds.length,
		},
		findings: evidence
			.filter(({ id }) => manifest.evidenceIds.includes(id))
			.map(({ id, kind }) => ({ evidenceId: id, kind }))
			.sort((a, b) => byCodePoint(a.evidenceId, b.evidenceId)),
		edges: {
			subsystem: edgesBetween(manifest.edges, subsystemsOf),
			system: edgesBetween(manifest.edges, systemsOf),
		},
		anchors: [
			...anchorsOf("evidence", evidence),
			...anchorsOf("behavior-change", behaviorChanges),
			...anchorsOf("edge", manifest.edges),
		].sort(
			(a, b) =>
				byCodePoint(a.id, b.id) || byCodePoint(a.record, b.record) || a.startLine - b.startLine,
		),
		patterns: patterns
			.map(({ id, matches, exceptions }) => ({
				patternId: id,
				matches: matches.length,
				occurrences: matches.reduce((sum, match) => sum + match.occurrences, 0),
				exceptionFileIds: sorted(exceptions.map((exception) => exception.fileId)),
			}))
			.sort((a, b) => byCodePoint(a.patternId, b.patternId)),
		batch: batchOf(patterns, marks),
	};
}
