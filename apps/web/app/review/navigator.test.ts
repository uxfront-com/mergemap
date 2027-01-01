import { layoutTerrain, pointsAt } from "@mergemap/terrain";
import { expect, test } from "vitest";

import { mapSelection } from "./map-selection";
import {
	contextOf,
	fallbackOf,
	filterFiles,
	nextUnreviewed,
	noFilter,
	orderOf,
	pruneTree,
	searchTexts,
	treeOf,
	treeRows,
	upcoming,
} from "./navigator";
import type { Filter } from "./navigator";
import { anchorAt, madeUpReview } from "./test-support";

const digest = `sha256:${"0".repeat(64)}`;

/** The made-up review, with one more file and one more owner of the behavior a search reads. */
function review() {
	const made = madeUpReview();
	const [first] = made.manifest.files;
	if (first === undefined) {
		throw new Error("The made-up review has no file.");
	}
	const manifest = {
		...made.manifest,
		files: [
			...made.manifest.files,
			{ ...first, fileId: "file_test", newPath: "lib/b.test.ts", ownerIds: ["sub_3"] },
		],
	};
	const [change] = made.behaviorChanges;
	if (change === undefined) {
		throw new Error("The made-up review has no behavior change.");
	}
	return {
		...made,
		manifest,
		behaviorChanges: [
			{ ...change, id: "bc_a", baseText: "Reads Slowly.", proposedText: "Reads quickly." },
			{
				...change,
				id: "bc_b",
				entity: { kind: "system" as const, id: "sys_b" },
				baseText: null,
				proposedText: "Keeps a journal.",
			},
		],
	};
}

const everyFile = (manifest: ReturnType<typeof review>["manifest"]) =>
	treeOf(manifest).flatMap(({ fileIds }) => fileIds);

test("C11: Tree has each file once, and the ones with no single owner in groups of their own", () => {
	const { manifest } = review();
	expect(
		treeOf(manifest).map(({ kind, name, fileIds, groups }) => [
			kind,
			name,
			fileIds,
			groups.map((group) => [group.name, group.fileIds]),
		]),
	).toEqual([
		["system", "System A", ["file_a"], [["One", ["file_a"]]]],
		["system", "System B", ["file_test"], [["Three", ["file_test"]]]],
		["several", "Several owners", ["file_shared"], []],
		["none", "No owner", ["file_free"], []],
	]);
});

test("C11: with owners that contradict each other, every file is under No owner", () => {
	const { manifest } = review();
	const [subsystem, ...others] = manifest.subsystems;
	if (subsystem === undefined) {
		throw new Error("The made-up review has no subsystem.");
	}
	const broken = { ...manifest, subsystems: [{ ...subsystem, systemId: "sys_gone" }, ...others] };
	expect(treeOf(broken).map(({ name, fileIds }) => [name, fileIds])).toEqual([
		["No owner", manifest.files.map(({ fileId }) => fileId)],
	]);
});

test("a closed group shows without what's inside it", () => {
	const tree = treeOf(review().manifest);
	const keys = (closed: Array<string>) =>
		treeRows(tree, (key) => closed.includes(key)).map(({ key, level }) => `${level} ${key}`);
	expect(keys([])).toEqual([
		"1 system sys_a",
		"2 subsystem sub_1",
		"3 file file_a",
		"1 system sys_b",
		"2 subsystem sub_3",
		"3 file file_test",
		"1 several several",
		"2 file file_shared",
		"1 none none",
		"2 file file_free",
	]);
	expect(keys(["system sys_a", "none none"])).toEqual([
		"1 system sys_a",
		"1 system sys_b",
		"2 subsystem sub_3",
		"3 file file_test",
		"1 several several",
		"2 file file_shared",
		"1 none none",
	]);
});

test("a row says its place among the rows with the same parent", () => {
	const rows = treeRows(treeOf(review().manifest), () => false);
	expect(rows.slice(0, 5).map(({ key, position, siblings }) => [key, position, siblings])).toEqual([
		["system sys_a", 1, 4],
		["subsystem sub_1", 1, 1],
		["file file_a", 1, 1],
		["system sys_b", 2, 4],
		["subsystem sub_3", 1, 1],
	]);
});

const kept = (filter: Partial<Filter>, marked: Array<string> = []) => {
	const made = review();
	const { files } = made.manifest;
	return [...filterFiles(files, searchTexts(made), new Set(marked), { ...noFilter(), ...filter })];
};

test.each([
	{ matches: "a path", text: " LIB/b ", files: ["file_test"] },
	{ matches: "an old path", text: "gone", files: ["file_free"] },
	{ matches: "a subsystem's name", text: "two", files: ["file_shared"] },
	{ matches: "a system's name", text: "system b", files: ["file_shared", "file_test"] },
	{ matches: "a text before", text: "reads slowly", files: ["file_a"] },
	{ matches: "a text after", text: "quickly", files: ["file_a"] },
	{ matches: "an owner's text", text: "journal", files: ["file_shared", "file_test"] },
	{ matches: "nothing", text: "zebra", files: [] },
	{ matches: "no two texts at once", text: "slowly. reads", files: [] },
])("C12: a search matches $matches", ({ text, files }) => {
	expect(kept({ text })).toEqual(files);
});

test("C12: a search keeps the filters that are on, and a match's parents", () => {
	expect(kept({ text: "journal", tests: true })).toEqual(["file_test"]);
	expect(kept({ text: "journal", unreviewed: true }, ["file_test"])).toEqual(["file_shared"]);
	expect(kept({ text: "journal", unreviewed: true, tests: true }, ["file_test"])).toEqual([]);
	const found = pruneTree(treeOf(review().manifest), (fileId) => fileId === "file_test");
	expect(treeRows(found, () => false).map(({ key }) => key)).toEqual([
		"system sys_b",
		"subsystem sub_3",
		"file file_test",
	]);
});

const stop = (fileId: string) => ({ fileId, anchor: anchorAt(fileId), reason: "Why." });
function listed() {
	const made = review();
	return {
		...made,
		paths: [
			{
				id: "path_1",
				question: "?",
				origin: "authored" as const,
				edgeIds: [],
				stops: [stop("file_free")],
			},
			{
				id: "path_2",
				question: "?",
				origin: "authored" as const,
				edgeIds: [],
				stops: [stop("file_same"), stop("file_shared"), stop("file_free")],
			},
		],
		patterns: [
			{
				id: "cmp_1/rule",
				ruleId: "rule",
				ruleVersion: "1",
				comparisonId: "cmp_1",
				manifestDigest: digest,
				candidates: ["file_test", "file_shared"],
				matches: [{ fileId: "file_test", occurrences: 1 }],
				exceptions: [{ fileId: "file_shared", reason: "Why." }],
			},
		],
	};
}

test("each view's order starts with what it lists, and reaches every changed file once", () => {
	const made = listed();
	expect(orderOf("plan", made)).toEqual(["file_free", "file_shared", "file_a", "file_test"]);
	expect(orderOf("patterns", made)).toEqual(["file_test", "file_shared", "file_a", "file_free"]);
	expect(orderOf("tree", made)).toEqual(everyFile(made.manifest));
});

test("C13: the next file is the next one with no mark, from the open file and around", () => {
	const order = ["a", "b", "c", "d"];
	expect(nextUnreviewed(order, new Set(), "a")).toBe("b");
	expect(nextUnreviewed(order, new Set(["c"]), "b")).toBe("d");
	expect(nextUnreviewed(order, new Set(["b"]), "d")).toBe("a");
	expect(nextUnreviewed(order, new Set(["a", "c", "d"]), "b")).toBeUndefined();
	expect(nextUnreviewed(order, new Set(["a"]), undefined)).toBe("b");
	expect(nextUnreviewed(order, new Set(), "not here")).toBe("a");
});

test("the upcoming files are the ones with no mark, from the open one on and around to the start", () => {
	const order = ["a", "b", "c", "d"];
	expect(upcoming(order, new Set(["d"]), "b")).toEqual(["c", "a"]);
	expect(upcoming(order, new Set(), undefined)).toEqual(order);
	expect(upcoming(order, new Set(["a", "c", "d"]), "b")).toEqual([]);
});

test("earlier: C12 an earlier step of the open route comes before another route", () => {
	const order = ["a", "b", "c", "d", "e"];
	const route = new Set(["a", "b", "c"]);
	expect(upcoming(order, new Set(["c"]), "b", route)).toEqual(["a", "d", "e"]);
	expect(upcoming(order, new Set(), "b", route)).toEqual(["c", "a", "d", "e"]);
	expect(upcoming(order, new Set(["a", "c"]), "b", route)).toEqual(["d", "e"]);
});

test("the next file keeps its path open when that path has it, and otherwise opens one that does", () => {
	const made = listed();
	expect(contextOf("plan", made, "file_free", { pathId: "path_2" })).toEqual({ pathId: "path_2" });
	expect(contextOf("plan", made, "file_shared", { pathId: "path_1" })).toEqual({
		pathId: "path_2",
	});
	expect(contextOf("plan", made, "file_a", { pathId: "path_1" })).toEqual({ pathId: "path_1" });
	expect(contextOf("patterns", made, "file_test", {})).toEqual({ patternId: "cmp_1/rule" });
	expect(contextOf("tree", made, "file_a", { pathId: "path_1" })).toEqual({});
});

test("C19: a row of Tree and its point on the map open the same, in either comparison", () => {
	const { manifest: before } = review();
	const [first, shared, free, last] = before.files;
	if (!first || !shared || !free || !last) {
		throw new Error("The made-up review has too few files.");
	}
	// The next revision moves a file to another owner, and lists its files in another order.
	const after = {
		...madeUpReview("review", "cmp_2").manifest,
		files: [last, free, { ...first, ownerIds: ["sub_3"] }, shared],
	};
	for (const manifest of [before, after]) {
		const rows = treeRows(treeOf(manifest), () => false);
		const layout = layoutTerrain(manifest);
		for (const level of ["system", "subsystem", "file"] as const) {
			const points = pointsAt(layout, level).filter(
				({ kind, fileIds }) => kind === level && fileIds.length > 0,
			);
			expect(points.length).toBeGreaterThan(0);
			for (const point of points) {
				const row = rows.find(({ key }) => key === `${level} ${point.id}`);
				expect(row).toBeDefined();
				const target =
					row !== undefined && "group" in row
						? { kind: level, fileIds: row.group.fileIds }
						: { kind: level, fileIds: [point.id] };
				for (const open of [undefined, "file_a", "file_test"]) {
					expect(mapSelection(manifest, target, open)).toEqual(mapSelection(manifest, point, open));
				}
			}
		}
	}
});

const fallbackNames = (made: Parameters<typeof fallbackOf>[0]) =>
	fallbackOf(made).map(({ name, fileIds }) => [name, fileIds]);

test("uncovered: C2 C14 a file with one owner is under it, and the others have two groups", () => {
	expect(fallbackNames({ ...review(), paths: [] })).toEqual([
		["One", ["file_a"]],
		["Three", ["file_test"]],
		["Several owners", ["file_shared"]],
		["No owner", ["file_free"]],
	]);
	expect(fallbackNames(listed())).toEqual([
		["One", ["file_a"]],
		["Three", ["file_test"]],
	]);
});

test("uncovered: C10 the groups hold still, whatever order the records come in", () => {
	const made = { ...review(), paths: [] };
	const { systems, subsystems, files } = made.manifest;
	const turned = {
		...made.manifest,
		systems: systems.toReversed(),
		subsystems: subsystems.toReversed(),
		files: files.toReversed(),
	};
	expect(fallbackOf({ ...made, manifest: turned })).toEqual(fallbackOf(made));
	expect(orderOf("plan", { ...made, manifest: turned })).toEqual(orderOf("plan", made));
});

test("uncovered: C11 with owners that contradict each other, every file is under No owner", () => {
	const { manifest } = review();
	const broken = { ...manifest, systems: [] };
	expect(fallbackNames({ manifest: broken, paths: [] })).toEqual([
		["No owner", ["file_a", "file_free", "file_test", "file_shared"]],
	]);
});

test("uncovered: C2 two subsystems of one name say their systems", () => {
	const made = review();
	const subsystems = made.manifest.subsystems.map((subsystem) => ({ ...subsystem, name: "API" }));
	const names = fallbackNames({ manifest: { ...made.manifest, subsystems }, paths: [] });
	expect(names.slice(0, 2).map(([name]) => name)).toEqual(["API, System A", "API, System B"]);
});

test("uncovered: C10 subsystems go by their system's name, their own, then their ID", () => {
	const { manifest } = review();
	const [file] = manifest.files;
	if (file === undefined) {
		throw new Error("The made-up review has no file.");
	}
	// The IDs sort the other way from the names, and the records come in neither order.
	const made = {
		...manifest,
		systems: [
			{ id: "sys_1", name: "Web" },
			{ id: "sys_2", name: "Core" },
		],
		subsystems: [
			{ id: "sub_1", name: "Alpha", systemId: "sys_1" },
			{ id: "sub_2", name: "Storage", systemId: "sys_2" },
			{ id: "sub_4", name: "Queue", systemId: "sys_2" },
			{ id: "sub_3", name: "Queue", systemId: "sys_2" },
		],
		// Every file has the same path, so only its ID is left to sort by.
		files: [
			["file_5", "sub_1"],
			["file_4", "sub_1"],
			["file_3", "sub_2"],
			["file_2", "sub_3"],
			["file_1", "sub_4"],
		].map(([fileId = "", owner = ""]) => ({ ...file, fileId, ownerIds: [owner] })),
	};
	expect(fallbackOf({ manifest: made, paths: [] }).map(({ id, fileIds }) => [id, fileIds])).toEqual(
		[
			["sub_3", ["file_2"]],
			["sub_4", ["file_1"]],
			["sub_2", ["file_3"]],
			["sub_1", ["file_4", "file_5"]],
		],
	);
});
