import { validate } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { ReviewInputError } from "./comparison";
import { edge, fileChange, objectId } from "./test-support";
import { traceOrder } from "./trace";
import type { TraceInput } from "./trace";

const about = { id: "path_1", question: "What does the change reach?" };

/** A route calls a handler, which a test imports. One helper stands alone. */
const input: TraceInput = {
	comparisonId: "cmp_1",
	files: [
		fileChange("helper", { ownerIds: ["sub_util"] }),
		fileChange("handler.test"),
		fileChange("handler"),
		fileChange("route"),
	],
	edges: [edge("route", "handler", { kind: "calls" }), edge("handler.test", "handler")],
	entryPointIds: ["file_route"],
	testFileIds: ["file_handler.test"],
};

const stopIds = (trace: ReturnType<typeof traceOrder>) =>
	trace.path.stops.map((stop) => stop.fileId);

test("traceOrder starts at a changed entry point and follows resolved edges to a test file", () => {
	const trace = traceOrder(input, about);

	expect(stopIds(trace)).toEqual(["file_route", "file_handler", "file_handler.test"]);
	expect(trace.path.edgeIds).toEqual(["edge_route_handler", "edge_handler.test_handler"]);
	expect(trace.path).toMatchObject({ ...about, origin: "deterministic" });
});

test("traceOrder gives every stop a reason", () => {
	const { path } = traceOrder(input, about);

	expect(path.stops.map((stop) => stop.reason)).toEqual([
		"An entry point the change touches.",
		"src/route.ts calls this file.",
		"This file imports src/handler.ts.",
	]);
});

test("traceOrder puts a file no edge reaches under its subsystem", () => {
	expect(traceOrder(input, about).fallback).toEqual([
		{ subsystemId: "sub_util", fileIds: ["file_helper"] },
	]);
});

test("traceOrder returns the same order on a second run", () => {
	// E–M, E–Z, M–Y and Z–A: breadth first takes M and Z before Y and A.
	const walk: TraceInput = {
		comparisonId: "cmp_1",
		files: ["A", "Y", "Z", "M", "E"].map((name) => fileChange(name)),
		edges: [edge("Z", "A"), edge("M", "Y"), edge("E", "Z"), edge("E", "M")],
		entryPointIds: ["file_E"],
		testFileIds: [],
	};
	const order = ["file_E", "file_M", "file_Z", "file_Y", "file_A"];

	expect(stopIds(traceOrder(walk, about))).toEqual(order);
	expect(stopIds(traceOrder(walk, about))).toEqual(order);
	const shuffled = { ...walk, files: [...walk.files].reverse(), edges: [...walk.edges].reverse() };
	expect(traceOrder(shuffled, about)).toEqual(traceOrder(walk, about));
});

test("traceOrder returns a path the contract accepts", () => {
	const { path } = traceOrder(input, about);

	expect(validate("review-path", path)).toEqual({ ok: true, value: path });
});

test("traceOrder never walks through a test file", () => {
	const trace = traceOrder(
		{ ...input, edges: [...input.edges, edge("handler.test", "helper")] },
		about,
	);

	expect(stopIds(trace)).toEqual(["file_route", "file_handler", "file_handler.test"]);
	expect(trace.fallback).toEqual([{ subsystemId: "sub_util", fileIds: ["file_helper"] }]);
});

test.each([
	["a candidate edge", edge("route", "helper", { status: "candidate" })],
	["an unresolved edge", edge("route", "helper", { status: "unresolved" })],
	[
		"an edge with an unresolved target",
		edge("route", "helper", { target: { kind: "unresolved", reference: "./helper" } }),
	],
	["an edge to a file the change leaves alone", edge("route", "unchanged")],
	["an edge from a file to itself", edge("route", "route")],
])("traceOrder never follows %s", (_, extra) => {
	const trace = traceOrder({ ...input, edges: [extra, ...input.edges] }, about);

	expect(stopIds(trace)).toEqual(["file_route", "file_handler", "file_handler.test"]);
	expect(trace.path.edgeIds).not.toContain(extra.id);
});

test("traceOrder starts again at each changed entry point the walk hasn't reached", () => {
	const trace = traceOrder(
		{
			...input,
			edges: [...input.edges, edge("job", "helper", { kind: "reads" })],
			files: [...input.files, fileChange("job")],
			entryPointIds: ["file_route", "file_gone", "file_job", "file_job"],
		},
		about,
	);

	expect(stopIds(trace)).toEqual([
		"file_job",
		"file_helper",
		"file_route",
		"file_handler",
		"file_handler.test",
	]);
	expect(trace.path.stops.map((stop) => stop.reason)).toEqual([
		"An entry point the change touches.",
		"src/job.ts reads this file.",
		"An entry point the change touches.",
		"src/route.ts calls this file.",
		"This file imports src/handler.ts.",
	]);
	expect(trace.fallback).toEqual([]);
});

test("traceOrder stops once at an entry point the walk already reached", () => {
	const trace = traceOrder({ ...input, entryPointIds: ["file_route", "file_handler"] }, about);

	expect(stopIds(trace)).toEqual(["file_handler", "file_handler.test", "file_route"]);
	expect(trace.path.stops.map((stop) => stop.reason)).toEqual([
		"An entry point the change touches.",
		"This file imports src/handler.ts.",
		"This file calls src/handler.ts.",
	]);
});

test("traceOrder follows the first edge by ID when two join the same files", () => {
	const twice = [
		edge("route", "handler", { id: "edge_b" }),
		edge("handler", "route", { id: "edge_a" }),
	];

	expect(traceOrder({ ...input, edges: twice }, about).path.edgeIds).toEqual(["edge_a"]);
});

test("traceOrder returns no stops and every file in the fallback when no entry point changed", () => {
	const trace = traceOrder(
		{
			...input,
			files: [
				fileChange("shared", { ownerIds: ["sub_core", "sub_util"] }),
				...input.files,
				fileChange("notes", { ownerIds: [] }),
			],
			entryPointIds: [],
		},
		about,
	);

	expect(trace.path.stops).toEqual([]);
	expect(trace.fallback).toEqual([
		{ subsystemId: "sub_core", fileIds: ["file_handler", "file_handler.test", "file_route"] },
		{ subsystemId: "sub_util", fileIds: ["file_helper"] },
		{ subsystemId: null, fileIds: ["file_notes", "file_shared"] },
	]);
});

test("traceOrder anchors each stop on the file's new blob, or its old one for a removal", () => {
	const removed = fileChange("handler", {
		status: "removed",
		newPath: null,
		newBlob: null,
		newMode: null,
		oldBlob: objectId("7"),
	});
	const { path } = traceOrder({ ...input, files: [fileChange("route"), removed] }, about);

	expect(path.stops.map((stop) => stop.anchor)).toEqual([
		{
			comparisonId: "cmp_1",
			fileId: "file_route",
			blob: objectId("2"),
			state: "current",
			target: { kind: "file" },
		},
		{
			comparisonId: "cmp_1",
			fileId: "file_handler",
			blob: objectId("7"),
			state: "current",
			target: { kind: "file" },
		},
	]);
});

test("traceOrder throws for a stop whose file has no blob on either side", () => {
	const blobless = fileChange("route", { oldBlob: null, newBlob: null });

	expect(() => traceOrder({ ...input, files: [blobless] }, about)).toThrow(ReviewInputError);
});
