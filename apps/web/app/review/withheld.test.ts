import { files as ids, madeUpReview } from "@mergemap/api/made-up-review";
import { standIns } from "@mergemap/review";
import { expect, test } from "vitest";

import { reviewNames } from "./map-text";
import { withWords } from "./withheld";

test("C4 every withheld name shows in words, and every file stays", async () => {
	const { manifest } = await madeUpReview();
	const [first, second, third] = manifest.files;
	if (first === undefined || second === undefined || third === undefined) {
		throw new Error("The made-up review changes three files.");
	}
	const producer = { id: "made-up", version: "1" };
	const sent = {
		...manifest,
		systems: [
			{ id: standIns.systemId(1), name: standIns.systemName(1) },
			{ id: "sys_2", name: "Billing" },
		],
		subsystems: [
			{
				id: standIns.subsystemId(1),
				name: standIns.subsystemName(1),
				systemId: standIns.systemId(1),
			},
		],
		files: [
			{ ...first, oldPath: standIns.file(1, "old"), newPath: standIns.file(1) },
			{ ...second, oldPath: standIns.file(2), newPath: null },
			third,
		],
		unchangedFiles: manifest.unchangedFiles.map((file) => ({ ...file, path: standIns.file(4) })),
		edges: [
			{
				id: "edge_1",
				kind: "imports" as const,
				sourceFileId: ids.changed,
				target: { kind: "unresolved" as const, reference: standIns.reference },
				status: "unresolved" as const,
				producer,
				anchors: [],
			},
		],
	};
	const { manifest: shown, withheld } = withWords(sent);
	expect(shown.files.map(({ oldPath, newPath }) => [oldPath, newPath])).toEqual([
		["A restricted path", "Restricted file 1"],
		["Restricted file 2", null],
		["src/lost.ts", "src/lost.ts"],
	]);
	expect(shown.unchangedFiles.map(({ path }) => path)).toEqual(["Restricted file 4"]);
	expect(shown.systems.map(({ name }) => name)).toEqual(["Restricted system 1", "Billing"]);
	expect(shown.subsystems.map(({ name }) => name)).toEqual(["Restricted subsystem 1"]);
	expect(shown.edges[0]?.target).toEqual({ kind: "unresolved", reference: "a restricted name" });
	expect([...withheld]).toEqual([ids.changed, ids.binary, ids.unchanged]);
	expect(reviewNames({ manifest: shown, full: shown }).get(ids.changed)).toBe("Restricted file 1");
	expect(JSON.stringify(shown)).not.toContain("withheld/");
});

test("C4 a review with no withheld name stays as it is", async () => {
	const { manifest } = await madeUpReview();
	const worded = withWords(manifest);
	expect(worded.manifest).toEqual(manifest);
	expect(worded.withheld.size).toBe(0);
});
