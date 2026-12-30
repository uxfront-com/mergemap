import type { Comparison, FileChange, ReviewMark } from "@mergemap/contracts";

/** One changed path as a provider reports it, before the file is identified. */
export type ChangedPath = Omit<FileChange, "fileId" | "ownerIds">;

/** What changed between two revisions, and which file each path is. */
export interface ChangeProvider {
	/** Every changed path of a comparison. A rename is one entry with both paths. */
	changes(comparison: Pick<Comparison, "base" | "head">): Promise<Array<ChangedPath>>;
	/** A file's stable ID and its subsystem IDs, read from one revision's tree. */
	identify(revision: string, path: string): Promise<Pick<FileChange, "fileId" | "ownerIds">>;
}

/** The text of a blob. */
export interface SourceProvider {
	/** A blob's text, or nothing when it is binary, missing or not the viewer's to read. */
	text(blob: string): Promise<string | undefined>;
}

/** The marks one transaction reads and writes: one reviewer's, on one comparison of one review. */
export interface MarkScope {
	reviewId: string;
	reviewerId: string;
	comparisonId: string;
}

/** The marks of one scope, inside a transaction. */
export interface MarkTransaction {
	/** Every mark in the scope, active or not. */
	list(): Promise<Array<ReviewMark>>;
	/** Writes each mark over the scope's mark for the same file, or adds it. */
	put(marks: Array<ReviewMark>): Promise<void>;
}

/** Where review marks are kept. */
export interface MarkStore {
	/** Runs `work` so that its reads and writes land together or not at all. */
	transaction<T>(scope: MarkScope, work: (marks: MarkTransaction) => Promise<T>): Promise<T>;
}
