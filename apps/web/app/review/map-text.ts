import type { DependencyEdge, SnapshotManifest } from "@mergemap/contracts";
import type { EdgeChange, ReviewEdge } from "@mergemap/graph";
import type { TerrainEdges, TerrainPoint } from "@mergemap/terrain";

import type { Review } from "./provider";
import { pathOf } from "./selection";
import { counted } from "./words";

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
	/** How many changed files it stands for, hidden ones too. A file on its own has none. */
	detail?: string;
}

/** The label of a point, from the name of its file, or of its system or subsystem. */
export function pointText(
	{ kind, fileIds, hiddenFileIds }: Pick<TerrainPoint, "kind" | "fileIds" | "hiddenFileIds">,
	name: string,
): PointText {
	if (kind === "file") {
		return { name };
	}
	const count = fileIds.length + hiddenFileIds.length;
	if (count === 0) {
		return { name, detail: "no changed files" };
	}
	const files = counted(count, kind === "group" ? "more file" : "file");
	const tests = counted(hiddenFileIds.length, "test");
	return { name, detail: hiddenFileIds.length === 0 ? files : `${files}, ${tests} hidden` };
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

/** What the change did to a connection, where that's known to be more than nothing. */
export const changeWords: Partial<Record<EdgeChange, string>> = {
	added: "added",
	removed: "removed",
	"evidence-changed": "evidence changed",
	"head-unknown": "unknown on the head",
	"base-unknown": "may be on the base too",
};

/**
 * A connection as a sentence, which says what the change did to it and when it isn't confirmed. One
 * to something that wasn't found has no other status, so there only the change is said.
 */
export function connectionText(
	{ kind, status, change }: Pick<ReviewEdge, "kind" | "status" | "change">,
	source: string,
	target: string,
	wasFound = true,
): string {
	const isUnconfirmed = wasFound && status !== "resolved" && change !== "head-unknown";
	const notes = [changeWords[change], isUnconfirmed && "not confirmed"].filter(Boolean).join(", ");
	return `${source} ${verbs[kind]} ${target}${notes && ` (${notes})`}`;
}

/** Connections the map doesn't draw for one reason, each as a sentence. */
export interface UndrawnGroup {
	reason: string;
	connections: Array<{ id: string; sentence: string }>;
}

/**
 * Every connection the map doesn't draw, by the reason why. A reason with none is left out.
 *
 * @param hidden The ones with a test file, which the map was never given.
 */
export function undrawnConnections(
	{ internal, unplaced, unresolved }: Pick<TerrainEdges, "internal" | "unplaced" | "unresolved">,
	names: Map<string, string>,
	hidden: Array<ReviewEdge> = [],
): Array<UndrawnGroup> {
	const nameOf = (fileId: string): string => names.get(fileId) ?? fileId;
	const between = (edges: TerrainEdges["internal"]): UndrawnGroup["connections"] =>
		edges.flatMap((edge) =>
			edge.pairs.map(({ edgeId, sourceFileId, targetFileId }) => ({
				id: edgeId,
				sentence: connectionText(edge, nameOf(sourceFileId), nameOf(targetFileId)),
			})),
		);
	const alone = (edges: Array<ReviewEdge>): UndrawnGroup["connections"] =>
		edges.map((edge) => {
			const { id, sourceFileId, target } = edge;
			const wasFound = target.kind === "file";
			const end = wasFound ? nameOf(target.fileId) : target.reference;
			return { id, sentence: connectionText(edge, nameOf(sourceFileId), end, wasFound) };
		});
	return [
		{ reason: "Inside one point of the map", connections: between(internal) },
		{ reason: "To or from a file with no place on the map", connections: between(unplaced) },
		{ reason: "To something that wasn't found", connections: alone(unresolved) },
		{ reason: "With a test file, which the map hides", connections: alone(hidden) },
	].filter(({ connections }) => connections.length > 0);
}
