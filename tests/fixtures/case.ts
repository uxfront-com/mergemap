import type {
	BehaviorChange,
	DependencyEdge,
	Evidence,
	PatternException,
	PatternMatch,
	Producer,
	Subsystem,
	System,
} from "../../packages/contracts/src/index";

/** A file of a case, with the one subsystem that owns it. */
export interface CaseFile {
	fileId: string;
	path: string;
	ownerId: string;
}

/** A line of a file's head blob that something is anchored to. */
export interface CaseLine {
	fileId: string;
	line: number;
}

/**
 * What one fixture holds, written by hand. The generator adds what follows from it: each blob,
 * digest, anchor and version.
 */
export interface Case {
	/** The case's folder under `fixtures/`. */
	folder: string;
	snapshotId: string;
	comparisonId: string;
	repositoryId: string;
	analyzer: Producer;
	systems: Array<System>;
	subsystems: Array<Subsystem>;
	files: Array<CaseFile & { status: "added" | "modified" }>;
	unchangedFiles: Array<CaseFile>;
	/** Each edge runs between two files, and `line` is its import line in the source file. */
	edges: Array<
		Pick<DependencyEdge, "id" | "kind" | "sourceFileId"> & { targetFileId: string; line?: number }
	>;
	evidence: Array<Pick<Evidence, "id" | "kind" | "source" | "summary"> & CaseLine>;
	behaviorChanges: Array<Omit<BehaviorChange, "anchors" | "origin"> & { line?: number }>;
	patterns: Array<{
		ruleId: string;
		ruleVersion: string;
		matches: Array<PatternMatch>;
		exceptions: Array<PatternException>;
	}>;
	/** Each mark is one made by hand: a single `marked` event with no batch. */
	marks: Array<{ fileId: string; reviewerId: string; reviewId: string; operationId: string }>;
}
