import { expect, test } from "vitest";

import { aggregateEdges } from "./aggregation";
import { resolveOwnership } from "./ownership";
import { edge, manifest } from "./test-support";

const ownership = resolveOwnership(manifest);
const subsystem = (id: string) => ({ kind: "subsystem" as const, id });
const system = (id: string) => ({ kind: "system" as const, id });
const file = (id: string) => ({ kind: "file" as const, id });
const pair = {
	edgeId: "edge_scheduler_database",
	sourceFileId: "file_scheduler",
	targetFileId: "file_database",
};

test("aggregateEdges projects one import as Execution → Storage at subsystem level", () => {
	expect(aggregateEdges(manifest.edges, ownership, "subsystem")).toEqual({
		edges: [
			{
				source: subsystem("sub_execution"),
				target: subsystem("sub_storage"),
				kind: "imports",
				status: "resolved",
				change: "kept",
				pairs: [pair],
			},
		],
		unresolved: [],
	});
});

test("aggregateEdges projects one import as Core Engine → Data Layer at system level", () => {
	expect(aggregateEdges(manifest.edges, ownership, "system")).toEqual({
		edges: [
			{
				source: system("sys_core"),
				target: system("sys_data"),
				kind: "imports",
				status: "resolved",
				change: "kept",
				pairs: [pair],
			},
		],
		unresolved: [],
	});
});

test("aggregateEdges keeps edges of different kinds apart", () => {
	const edges = [
		edge("edge_1", "file_scheduler", "file_database"),
		edge("edge_2", "file_worker", "file_database", { kind: "calls" }),
	];

	expect(aggregateEdges(edges, ownership, "subsystem").edges).toMatchObject([
		{ kind: "calls", pairs: [{ edgeId: "edge_2" }] },
		{ kind: "imports", pairs: [{ edgeId: "edge_1" }] },
	]);
});

test("aggregateEdges keeps edges of different evidence status apart", () => {
	const edges = [
		edge("edge_1", "file_scheduler", "file_database"),
		edge("edge_2", "file_worker", "file_database", { status: "candidate" }),
		edge("edge_3", "file_worker", "file_database", { status: "unresolved" }),
	];

	expect(aggregateEdges(edges, ownership, "system").edges).toMatchObject([
		{ status: "candidate", pairs: [{ edgeId: "edge_2" }] },
		{ status: "resolved", pairs: [{ edgeId: "edge_1" }] },
		{ status: "unresolved", pairs: [{ edgeId: "edge_3" }] },
	]);
});

test("aggregateEdges keeps edges the change treats differently apart", () => {
	const edges = [
		edge("edge_1", "file_scheduler", "file_database", { change: "added" }),
		edge("edge_2", "file_worker", "file_database", { change: "removed" }),
		edge("edge_3", "file_worker", "file_database", { change: "added" }),
	];

	expect(aggregateEdges(edges, ownership, "system").edges).toMatchObject([
		{ change: "added", pairs: [{ edgeId: "edge_1" }, { edgeId: "edge_3" }] },
		{ change: "removed", pairs: [{ edgeId: "edge_2" }] },
	]);
});

test("aggregateEdges keeps an edge inside one subsystem", () => {
	const edges = [edge("edge_1", "file_scheduler", "file_worker")];

	expect(aggregateEdges(edges, ownership, "subsystem").edges).toEqual([
		{
			source: subsystem("sub_execution"),
			target: subsystem("sub_execution"),
			kind: "imports",
			status: "resolved",
			change: "kept",
			pairs: [{ edgeId: "edge_1", sourceFileId: "file_scheduler", targetFileId: "file_worker" }],
		},
	]);
});

test("aggregateEdges lists every file pair of a group, by edge ID", () => {
	const edges = [
		edge("edge_b", "file_worker", "file_database"),
		edge("edge_a", "file_scheduler", "file_database"),
		edge("edge_c", "file_scheduler", "file_database"),
	];

	const { edges: groups } = aggregateEdges(edges, ownership, "subsystem");
	expect(groups).toHaveLength(1);
	expect(groups[0]?.pairs).toEqual([
		{ edgeId: "edge_a", sourceFileId: "file_scheduler", targetFileId: "file_database" },
		{ edgeId: "edge_b", sourceFileId: "file_worker", targetFileId: "file_database" },
		{ edgeId: "edge_c", sourceFileId: "file_scheduler", targetFileId: "file_database" },
	]);
});

test("aggregateEdges never reverses an edge", () => {
	const edges = [
		edge("edge_1", "file_scheduler", "file_database"),
		edge("edge_2", "file_database", "file_scheduler"),
	];

	expect(aggregateEdges(edges, ownership, "system").edges).toMatchObject([
		{ source: system("sys_core"), target: system("sys_data"), pairs: [{ edgeId: "edge_1" }] },
		{ source: system("sys_data"), target: system("sys_core"), pairs: [{ edgeId: "edge_2" }] },
	]);
});

test("aggregateEdges keeps a file with no single owner as its own endpoint", () => {
	const edges = [
		edge("edge_1", "file_retry", "file_database"),
		edge("edge_2", "file_types", "file_notes"),
		edge("edge_3", "file_scheduler", "file_unchanged"),
	];

	expect(aggregateEdges(edges, ownership, "subsystem").edges).toMatchObject([
		{ source: file("file_retry"), target: subsystem("sub_storage") },
		{ source: file("file_types"), target: file("file_notes") },
		{ source: subsystem("sub_execution"), target: file("file_unchanged") },
	]);
	// Both of the retry file's subsystems are in one system, so it has one owner at that level.
	expect(aggregateEdges(edges, ownership, "system").edges).toMatchObject([
		{ source: file("file_types"), target: file("file_notes") },
		{ source: system("sys_core"), target: file("file_unchanged") },
		{ source: system("sys_core"), target: system("sys_data") },
	]);
});

test("aggregateEdges returns an edge with an unresolved target apart, untouched", () => {
	const lost = edge("edge_lost", "file_scheduler", "", {
		status: "unresolved",
		target: { kind: "unresolved", reference: "./missing" },
	});

	const result = aggregateEdges([lost, ...manifest.edges], ownership, "subsystem");

	expect(result.unresolved).toEqual([lost]);
	expect(result.unresolved[0]).toBe(lost);
	expect(result.edges).toHaveLength(1);
});

test("aggregateEdges tells a file from a subsystem with the same ID", () => {
	const edges = [
		edge("edge_1", "file_notes", "sub_storage"),
		edge("edge_2", "file_notes", "file_database"),
	];

	const reversed = [
		edge("edge_3", "sub_storage", "file_notes"),
		edge("edge_4", "file_database", "file_notes"),
	];

	expect(aggregateEdges(edges, ownership, "subsystem").edges).toMatchObject([
		{ target: file("sub_storage"), pairs: [{ edgeId: "edge_1" }] },
		{ target: subsystem("sub_storage"), pairs: [{ edgeId: "edge_2" }] },
	]);
	expect(aggregateEdges(reversed, ownership, "subsystem").edges).toMatchObject([
		{ source: file("sub_storage"), pairs: [{ edgeId: "edge_3" }] },
		{ source: subsystem("sub_storage"), pairs: [{ edgeId: "edge_4" }] },
	]);
});

test("aggregateEdges returns nothing for no edges, and the same groups in any order of edges", () => {
	const edges = [
		edge("edge_1", "file_scheduler", "file_database"),
		edge("edge_2", "file_database", "file_scheduler", { kind: "calls" }),
		edge("edge_3", "file_worker", "file_database"),
	];

	expect(aggregateEdges([], ownership, "system")).toEqual({ edges: [], unresolved: [] });
	expect(aggregateEdges([...edges].reverse(), ownership, "system")).toEqual(
		aggregateEdges(edges, ownership, "system"),
	);
});

test("aggregateEdges keeps each file as its own endpoint at file level", () => {
	const edges = [
		edge("edge_1", "file_scheduler", "file_database"),
		edge("edge_2", "file_scheduler", "file_database"),
		edge("edge_3", "file_database", "file_retry"),
	];

	expect(aggregateEdges(edges, ownership, "file").edges).toMatchObject([
		{ source: file("file_database"), target: file("file_retry"), pairs: [{ edgeId: "edge_3" }] },
		{
			source: file("file_scheduler"),
			target: file("file_database"),
			pairs: [{ edgeId: "edge_1" }, { edgeId: "edge_2" }],
		},
	]);
});
