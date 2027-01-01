import type {
	BehaviorChange,
	CheckRun,
	Commit,
	DependencyEdge,
	Evidence,
	PatternException,
	PatternMatch,
	PatternTransformation,
	Producer,
	PullRequest,
	ReviewPath,
	Subsystem,
	System,
} from "../../packages/contracts/src/index";
import type { TraceInput } from "../../packages/review/src/trace";

/** A file of a case, with the one subsystem that owns it. */
export interface CaseFile {
	fileId: string;
	path: string;
	ownerId: string;
}

/** A changed file. A modified one may give its text on both sides, which the generator writes. */
export type CaseChange = CaseFile &
	({ status: "added" } | { status: "modified"; text?: { base: string; head: string } });

/** A line of a file's head blob that something is anchored to. */
export interface CaseLine {
	fileId: string;
	line: number;
}

/** A commit of a case, with the changed files it touches. */
export interface CaseCommit extends Omit<Commit, "id"> {
	fileIds: Array<string>;
}

/** A finished check. It tested the head, or the head of the commit it names by its comparison. */
export interface CaseCheck extends Omit<CheckRun, "revision"> {
	testedComparisonId?: string;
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
	pullRequest: PullRequest;
	/** From the base to the head, or null when the provider gave only the combined patch. */
	commits: Array<CaseCommit> | null;
	checks: Array<CaseCheck>;
	repositoryId: string;
	analyzer: Producer;
	systems: Array<System>;
	subsystems: Array<Subsystem>;
	/** A case gives the text of its files here or by hand under `source/`, and never both. */
	files: Array<CaseChange>;
	unchangedFiles: Array<CaseFile>;
	/** Each edge runs between two files, and `line` is its import line in the source file. */
	edges: Array<
		Pick<DependencyEdge, "id" | "kind" | "sourceFileId"> & { targetFileId: string; line?: number }
	>;
	evidence: Array<Pick<Evidence, "id" | "kind" | "source" | "summary"> & CaseLine>;
	behaviorChanges: Array<Omit<BehaviorChange, "anchors" | "origin"> & { at?: CaseLine }>;
	patterns: Array<{
		ruleId: string;
		ruleVersion: string;
		transformation: PatternTransformation;
		matches: Array<PatternMatch>;
		exceptions: Array<PatternException>;
	}>;
	/** Each path is the trace from its entry points, through the case's own edges. */
	reviewPaths: Array<
		Pick<ReviewPath, "id" | "question"> & Pick<TraceInput, "entryPointIds" | "testFileIds">
	>;
	/** Each mark is one made by hand: a single `marked` event with no batch. */
	marks: Array<{ fileId: string; reviewerId: string; reviewId: string; operationId: string }>;
}
