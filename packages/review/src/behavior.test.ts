import type { BehaviorChange } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { behaviorAround, behaviorEntitiesOf } from "./behavior";

const change = (kind: BehaviorChange["entity"]["kind"], id: string): BehaviorChange => ({
	id: `${kind} ${id}`,
	entity: { kind, id },
	sectionId: ":intro",
	baseText: null,
	proposedText: "New.",
	origin: "authored",
	evidenceIds: [],
	verification: "unverified",
	anchors: [],
});

const manifest = {
	subsystems: [
		{ id: "sub_1", name: "One", systemId: "sys_a" },
		{ id: "sub_2", name: "Two", systemId: "sys_a" },
	],
};
const file = { fileId: "file_a", ownerIds: ["sub_2", "sub_1", "sub_gone"] };

test("a file's behavior is that of its systems, its subsystems and itself, each once", () => {
	expect(behaviorEntitiesOf(manifest, file).map(({ kind, id }) => `${kind} ${id}`)).toEqual([
		"system sys_a",
		"system sub_gone",
		"subsystem sub_2",
		"subsystem sub_1",
		"subsystem sub_gone",
		"file file_a",
	]);
});

test("only the changes of a file and its owners are around it, in that order", () => {
	const behaviorChanges = [
		change("file", "file_a"),
		change("file", "file_b"),
		change("subsystem", "sub_1"),
		// The same ID as a subsystem's, on another kind of owner.
		change("system", "sub_1"),
		change("system", "sys_a"),
	];
	const around = behaviorAround({ manifest, behaviorChanges }, file);
	expect(around.map(({ id }) => id)).toEqual(["system sys_a", "subsystem sub_1", "file file_a"]);
	expect(behaviorAround({ manifest, behaviorChanges }, { ...file, ownerIds: [] })).toEqual([
		behaviorChanges[0],
	]);
});
