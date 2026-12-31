import type { DependencyEdge } from "@mergemap/contracts";

import type { EdgeChange, ReviewEdge } from "./edge-change";
import { byCodePoint } from "./order";
import type { FileOwnership, Ownership } from "./ownership";

/** What a reviewer sees an edge end at: a system, a subsystem or a file. */
export interface Endpoint {
	kind: "system" | "subsystem" | "file";
	id: string;
}

/** Every file edge of one kind, status and change between two endpoints, with its file pairs. */
export interface AggregateEdge {
	source: Endpoint;
	target: Endpoint;
	kind: DependencyEdge["kind"];
	status: DependencyEdge["status"];
	change: EdgeChange;
	pairs: Array<{ edgeId: string; sourceFileId: string; targetFileId: string }>;
}

/** The edges by visible endpoint, and those whose target no file is. */
export interface Aggregation {
	edges: Array<AggregateEdge>;
	unresolved: Array<ReviewEdge>;
}

/** How closely a reviewer looks: at whole systems, at their subsystems or at single files. */
export type Level = "system" | "subsystem" | "file";

/**
 * A file's endpoint at a level: its one owner there, or itself at file level. A file with no
 * single owner at that level, or one the ownership doesn't have, is its own endpoint too, so
 * nothing is guessed.
 */
function endpointOf(fileId: string, owners: FileOwnership | undefined, level: Level): Endpoint {
	if (level === "file") {
		return { kind: "file", id: fileId };
	}
	const [owner, ...others] =
		(level === "subsystem" ? owners?.subsystemIds : owners?.systemIds) ?? [];
	return owner !== undefined && others.length === 0
		? { kind: level, id: owner }
		: { kind: "file", id: fileId };
}

/** What two edges share when they are one aggregate edge, in the order the result is sorted by. */
const groupOf = ({ source, target, kind, status, change }: AggregateEdge): Array<string> => [
	source.kind,
	source.id,
	target.kind,
	target.id,
	kind,
	status,
	change,
];

function byGroup(a: AggregateEdge, b: AggregateEdge): number {
	const other = groupOf(b);
	return groupOf(a).reduce(
		(order, part, index) => order || byCodePoint(part, other[index] ?? ""),
		0,
	);
}

/**
 * Groups file edges by the endpoints a reviewer sees at a level, by kind, by evidence status and by
 * what the change did to them. Each group lists its file pairs. An edge inside one endpoint is
 * kept, and direction is never reversed. An edge with an unresolved target is returned apart,
 * untouched.
 */
export function aggregateEdges(
	edges: Array<ReviewEdge>,
	ownership: Pick<Ownership, "files">,
	level: Level,
): Aggregation {
	const owners = new Map(ownership.files.map((file) => [file.fileId, file]));
	const groups = new Map<string, AggregateEdge>();
	const unresolved: Array<ReviewEdge> = [];
	for (const edge of edges) {
		if (edge.target.kind !== "file") {
			unresolved.push(edge);
			continue;
		}
		const sourceFileId = edge.sourceFileId;
		const targetFileId = edge.target.fileId;
		const group: AggregateEdge = {
			source: endpointOf(sourceFileId, owners.get(sourceFileId), level),
			target: endpointOf(targetFileId, owners.get(targetFileId), level),
			kind: edge.kind,
			status: edge.status,
			change: edge.change,
			pairs: [],
		};
		const key = JSON.stringify(groupOf(group));
		const pairs = groups.get(key)?.pairs ?? group.pairs;
		pairs.push({ edgeId: edge.id, sourceFileId, targetFileId });
		groups.set(key, { ...group, pairs });
	}
	for (const group of groups.values()) {
		group.pairs.sort((a, b) => byCodePoint(a.edgeId, b.edgeId));
	}
	return { edges: [...groups.values()].sort(byGroup), unresolved };
}
