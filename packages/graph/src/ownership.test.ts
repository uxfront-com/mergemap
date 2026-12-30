import { validate } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { InconsistentTopologyError, resolveOwnership } from "./ownership";
import { manifest } from "./test-support";

test("the test topology is a manifest the contract accepts", () => {
	expect(validate("snapshot-manifest", manifest)).toEqual({ ok: true, value: manifest });
});

test("resolveOwnership resolves a file to its subsystems and their systems", () => {
	const { files } = resolveOwnership(manifest);

	expect(files.find((file) => file.fileId === "file_scheduler")).toEqual({
		fileId: "file_scheduler",
		subsystemIds: ["sub_execution"],
		systemIds: ["sys_core"],
		state: "single",
	});
	expect(files.find((file) => file.fileId === "file_database")).toEqual({
		fileId: "file_database",
		subsystemIds: ["sub_storage"],
		systemIds: ["sys_data"],
		state: "single",
	});
});

test("resolveOwnership keeps a file with several owners and a file with none in the list and the totals", () => {
	const { files, totals } = resolveOwnership(manifest);

	expect(files.map((file) => file.fileId)).toEqual(manifest.files.map((file) => file.fileId));
	expect(files.filter((file) => file.state !== "single")).toEqual([
		{
			fileId: "file_retry",
			subsystemIds: ["sub_execution", "sub_queue"],
			systemIds: ["sys_core"],
			state: "several",
		},
		{
			fileId: "file_types",
			subsystemIds: ["sub_execution", "sub_storage"],
			systemIds: ["sys_core", "sys_data"],
			state: "several",
		},
		{ fileId: "file_notes", subsystemIds: [], systemIds: [], state: "none" },
	]);
	expect(totals).toEqual({
		files: 6,
		single: 3,
		several: 2,
		none: 1,
		bySubsystem: { sub_execution: 4, sub_queue: 1, sub_storage: 2 },
		bySystem: { sys_core: 4, sys_data: 2 },
	});
});

test("resolveOwnership counts a subsystem and a system with no file as 0", () => {
	const { totals } = resolveOwnership({ ...manifest, files: [] });

	expect(totals).toEqual({
		files: 0,
		single: 0,
		several: 0,
		none: 0,
		bySubsystem: { sub_execution: 0, sub_queue: 0, sub_storage: 0 },
		bySystem: { sys_core: 0, sys_data: 0 },
	});
});

test("resolveOwnership counts an owner a file names twice once", () => {
	const twice = [{ fileId: "file_a", ownerIds: ["sub_queue", "sub_queue"] }];
	const { files, totals } = resolveOwnership({ ...manifest, files: twice });

	expect(files).toEqual([
		{ fileId: "file_a", subsystemIds: ["sub_queue"], systemIds: ["sys_core"], state: "single" },
	]);
	expect(totals.bySubsystem.sub_queue).toBe(1);
});

test("resolveOwnership throws for every owner that is no subsystem and every system that is none", () => {
	const broken = {
		systems: manifest.systems,
		subsystems: [...manifest.subsystems, { id: "sub_lost", name: "Lost", systemId: "sys_gone" }],
		files: [
			{ fileId: "file_a", ownerIds: ["sub_typo", "sub_storage"] },
			{ fileId: "file_b", ownerIds: ["sub_typo", "sub_other"] },
		],
	};

	const thrown = (() => {
		try {
			return resolveOwnership(broken);
		} catch (error) {
			return error;
		}
	})();
	expect(thrown).toBeInstanceOf(InconsistentTopologyError);
	expect(thrown).toMatchObject({
		ids: ["sub_other", "sub_typo", "sys_gone"],
		message:
			"The topology names sub_other, sub_typo, sys_gone, and defines no subsystem or system with that ID.",
	});
});

test("resolveOwnership counts under an ID that is also a name every object has", () => {
	const { totals } = resolveOwnership({
		systems: [{ id: "__proto__", name: "System" }],
		subsystems: [{ id: "constructor", name: "Subsystem", systemId: "__proto__" }],
		files: [{ fileId: "file_a", ownerIds: ["constructor"] }],
	});

	expect(Object.entries(totals.bySubsystem)).toEqual([["constructor", 1]]);
	expect(Object.entries(totals.bySystem)).toEqual([["__proto__", 1]]);
});
