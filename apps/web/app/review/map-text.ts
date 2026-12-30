import type { DependencyEdge, SnapshotManifest } from "@mergemap/contracts";
import type { TerrainEdges, TerrainPoint } from "@mergemap/terrain";

import type { Review } from "./provider";
import { pathOf } from "./selection";

/** What each file goes by on the map, by its ID: its own name, or its path when two share one. */
export function fileNames(
	manifest: Pick<SnapshotManifest, "files" | "unchangedFiles">,
): Map<string, string> {
	const files = [
		...manifest.files.map((file) => ({ fileId: file.fileId, path: pathOf(file) })),
		...manifest.unchangedFiles,
	].map(({ fileId, path }) => ({ fileId, path, name: path.slice(path.lastIndexOf("/") + 1) }));
	const uses = new Map<string, number>();
	for (const { name } of files) {
		uses.set(name, (uses.get(name) ?? 0) + 1);
	}
	return new Map(
		files.map(({ fileId, path, name }) => [fileId, uses.get(name) === 1 ? name : path]),
	);
}

/** What each file of a review goes by: its name in the whole pull request, where it's in it. */
export const reviewNames = ({ manifest, full }: Pick<Review, "manifest" | "full">) =>
	new Map([...fileNames(manifest), ...fileNames(full)]);

/** What a point's label says. */
export interface PointText {
	name: string;
	/** How many changed files it stands for. A file on its own has none. */
	detail?: string;
}

/** The label of a point, from the name of its file, or of its system or subsystem. */
export function pointText({ kind, fileIds }: TerrainPoint, name: string): PointText {
	if (kind === "file") {
		return { name };
	}
	const { length } = fileIds;
	const files = length === 1 ? "file" : "files";
	if (length === 0) {
		return { name, detail: "no changed files" };
	}
	return { name, detail: kind === "group" ? `${length} more ${files}` : `${length} ${files}` };
}

/** How each kind of connection reads, between its source and its target. */
const verbs: Record<DependencyEdge["kind"], string> = {
	imports: "imports",
	calls: "calls",
	implements: "implements",
	extends: "extends",
	publishes: "publishes to",
	subscribes: "subscribes to",
	http: "sends HTTP requests to",
	grpc: "sends gRPC requests to",
	reads: "reads",
	writes: "writes to",
	configures: "configures",
};

/** A connection between two files as a sentence, which says when it isn't confirmed. */
export const connectionText = (
	{ kind, status }: Pick<DependencyEdge, "kind" | "status">,
	source: string,
	target: string,
): string => `${source} ${verbs[kind]} ${target}${status === "resolved" ? "" : " (not confirmed)"}`;

/** Connections the map doesn't draw for one reason, each as a sentence. */
export interface UndrawnGroup {
	reason: string;
	connections: Array<{ id: string; sentence: string }>;
}

/** Every connection the map can't draw, by the reason why. A reason with none is left out. */
export function undrawnConnections(
	{ internal, unplaced, unresolved }: Pick<TerrainEdges, "internal" | "unplaced" | "unresolved">,
	names: Map<string, string>,
): Array<UndrawnGroup> {
	const nameOf = (fileId: string): string => names.get(fileId) ?? fileId;
	const between = (edges: TerrainEdges["internal"]): UndrawnGroup["connections"] =>
		edges.flatMap((edge) =>
			edge.pairs.map(({ edgeId, sourceFileId, targetFileId }) => ({
				id: edgeId,
				sentence: connectionText(edge, nameOf(sourceFileId), nameOf(targetFileId)),
			})),
		);
	return [
		{ reason: "Inside one point of the map", connections: between(internal) },
		{ reason: "To or from a file with no place on the map", connections: between(unplaced) },
		{
			reason: "To something that wasn't found",
			connections: unresolved.map(({ id, kind, sourceFileId, target }) => ({
				id,
				sentence: `${nameOf(sourceFileId)} ${verbs[kind]} ${
					target.kind === "unresolved" ? target.reference : nameOf(target.fileId)
				}`,
			})),
		},
	].filter(({ connections }) => connections.length > 0);
}
