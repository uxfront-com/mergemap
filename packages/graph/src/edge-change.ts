import type { DependencyEdge, SnapshotManifest } from "@mergemap/contracts";

/**
 * What a review's change did to an edge. `head-unknown` is one the head can't confirm, and
 * `base-unknown` one the head has that may be on the base too. `unstated` is one whose evidence
 * names no side.
 */
export type EdgeChange =
	| "added"
	| "removed"
	| "kept"
	| "evidence-changed"
	| "head-unknown"
	| "base-unknown"
	| "unstated";

/** An edge of a review, with what the change did to it. */
export interface ReviewEdge extends DependencyEdge {
	change: EdgeChange;
}

/**
 * How many edges between unchanged files a review holds at most. One changed configuration can move
 * the links of a whole repository, and the manifest has to stay small enough to send.
 */
export const UNCHANGED_LIMIT = 2000;

/** Whether a review has as many links between unchanged files as it can hold, so it may lack some. */
export function isAtUnchangedLimit({
	edges,
	files,
}: Pick<SnapshotManifest, "edges" | "files">): boolean {
	const changed = new Set(files.map(({ fileId }) => fileId));
	const between = edges.filter(
		({ sourceFileId, target }) =>
			!changed.has(sourceFileId) && !(target.kind === "file" && changed.has(target.fileId)),
	);
	return between.length >= UNCHANGED_LIMIT;
}

/** What the change did to one edge. `isWhole` says whether both sides of a file were analyzed whole. */
function changeOf(
	{ anchors, status, oldStatus, sourceFileId }: DependencyEdge,
	isWhole: (fileId: string) => boolean,
): EdgeChange {
	const sides = new Set(
		anchors.flatMap(({ target }) => (target.kind === "lines" ? [target.side] : [])),
	);
	if (sides.size === 0) {
		return oldStatus === undefined ? "unstated" : "evidence-changed";
	}
	const isOnHead = sides.has("new");
	if (!isOnHead && status === "unresolved") {
		return "head-unknown";
	}
	if (oldStatus !== undefined) {
		return "evidence-changed";
	}
	if (!isOnHead) {
		return "removed";
	}
	if (sides.has("old")) {
		return "kept";
	}
	return isWhole(sourceFileId) ? "added" : "base-unknown";
}

/**
 * Each edge of a snapshot with what the change did to it, which its anchors and its `oldStatus` say.
 * An edge on the head alone is added only where the base was read whole or didn't have the file.
 */
export function changedEdges({
	edges,
	files,
	coverage,
}: Pick<SnapshotManifest, "edges" | "files" | "coverage">): Array<ReviewEdge> {
	const whole = new Set([
		...files.filter(({ status }) => status === "added").map(({ fileId }) => fileId),
		...coverage.flatMap(({ scope, capabilities }) =>
			scope.kind === "file" && capabilities.semantics.status === "available" ? [scope.fileId] : [],
		),
	]);
	return edges.map((edge) => ({
		...edge,
		change: changeOf(edge, (fileId) => whole.has(fileId)),
	}));
}
