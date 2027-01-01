import type { DependencyEdge, FileChange, ReviewPath } from "@mergemap/contracts";

import { pathOf, ReviewInputError } from "./comparison";
import { byCodePoint } from "./order";

/** What a trace is ordered from. The contract has no field for an entry point or a test. */
export interface TraceInput {
	comparisonId: string;
	files: Array<FileChange>;
	edges: Array<DependencyEdge>;
	entryPointIds: Array<string>;
	testFileIds: Array<string>;
}

/** A review path through the changed files, and the files it didn't reach. */
export interface Trace {
	path: ReviewPath;
	/** The changed files no stop reached, by subsystem. A file with no owner or several is under `null`. */
	fallback: Array<{ subsystemId: string | null; fileIds: Array<string> }>;
}

/** How a stop's reason words each kind of edge, between the file that has it and its target. */
export const verbs: Record<DependencyEdge["kind"], string> = {
	imports: "imports",
	calls: "calls",
	implements: "implements",
	extends: "extends",
	publishes: "publishes to",
	subscribes: "subscribes to",
	http: "calls over HTTP",
	grpc: "calls over gRPC",
	reads: "reads",
	writes: "writes",
	configures: "configures",
};

const entryPointReason = "An entry point the change touches.";

interface Neighbour {
	fileId: string;
	edge: DependencyEdge;
}

/** Each file's neighbours: the files a resolved edge joins it to, either way. */
function neighboursOf(edges: Array<DependencyEdge>) {
	const neighbours = new Map<string, Array<Neighbour>>();
	const join = (from: string, to: string, edge: DependencyEdge) => {
		const list = neighbours.get(from) ?? [];
		list.push({ fileId: to, edge });
		neighbours.set(from, list);
	};
	for (const edge of edges) {
		if (edge.status !== "resolved" || edge.target.kind !== "file") {
			continue;
		}
		const source = edge.sourceFileId;
		const target = edge.target.fileId;
		join(source, target, edge);
		join(target, source, edge);
	}
	for (const list of neighbours.values()) {
		list.sort((a, b) => byCodePoint(a.fileId, b.fileId) || byCodePoint(a.edge.id, b.edge.id));
	}
	return neighbours;
}

/**
 * Orders a trace through the changed files, the same way every time. The walk is breadth first:
 * it starts at the first changed entry point by file ID, takes the stops in the order they were
 * added, and adds each one's neighbours in file ID order. A test file is a stop and is never
 * walked through. Each changed entry point the walk hasn't reached starts it again.
 *
 * @param about The path's ID and the question it answers.
 * @throws ReviewInputError when a stop's file has no blob on either side.
 */
export function traceOrder(input: TraceInput, about: Pick<ReviewPath, "id" | "question">): Trace {
	const changed = new Map(input.files.map((file) => [file.fileId, file]));
	const neighbours = neighboursOf(input.edges);
	const tests = new Set(input.testFileIds);

	const stops: ReviewPath["stops"] = [];
	const edgeIds: Array<string> = [];
	const reached = new Set<string>();
	const stopAt = (file: FileChange, reason: string) => {
		const blob = file.newBlob ?? file.oldBlob;
		if (blob === null) {
			throw new ReviewInputError(pathOf(file), "has no blob on either side");
		}
		const anchor = {
			comparisonId: input.comparisonId,
			fileId: file.fileId,
			blob,
			state: "current" as const,
			target: { kind: "file" as const },
		};
		stops.push({ fileId: file.fileId, anchor, reason });
		reached.add(file.fileId);
	};

	const entryPoints = [...new Set(input.entryPointIds)].sort(byCodePoint);
	for (const entryPointId of entryPoints) {
		const entryPoint = changed.get(entryPointId);
		if (entryPoint === undefined || reached.has(entryPointId)) {
			continue;
		}
		let next = stops.length;
		stopAt(entryPoint, entryPointReason);
		for (; next < stops.length; next += 1) {
			const from = changed.get(stops[next]?.fileId ?? "");
			if (from === undefined || tests.has(from.fileId)) {
				continue;
			}
			for (const { fileId, edge } of neighbours.get(from.fileId) ?? []) {
				const file = changed.get(fileId);
				if (file === undefined || reached.has(fileId)) {
					continue;
				}
				const verb = verbs[edge.kind];
				const reason =
					edge.sourceFileId === from.fileId
						? `${pathOf(from)} ${verb} this file.`
						: `This file ${verb} ${pathOf(from)}.`;
				stopAt(file, reason);
				edgeIds.push(edge.id);
			}
		}
	}

	const groups = new Map<string | null, Array<string>>();
	for (const file of input.files) {
		if (reached.has(file.fileId)) {
			continue;
		}
		const [owner, ...others] = file.ownerIds;
		const subsystemId = owner !== undefined && others.length === 0 ? owner : null;
		const fileIds = groups.get(subsystemId) ?? [];
		fileIds.push(file.fileId);
		groups.set(subsystemId, fileIds);
	}
	const fallback = [...groups]
		.map(([subsystemId, fileIds]) => ({ subsystemId, fileIds: fileIds.sort(byCodePoint) }))
		.sort((a, b) => {
			if (a.subsystemId === null || b.subsystemId === null) {
				return Number(a.subsystemId === null) - Number(b.subsystemId === null);
			}
			return byCodePoint(a.subsystemId, b.subsystemId);
		});

	return {
		path: { id: about.id, question: about.question, stops, origin: "deterministic", edgeIds },
		fallback,
	};
}
