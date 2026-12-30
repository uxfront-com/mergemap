import { expect, test } from "vitest";

import { codespaceTopology, directoryOwner, readCodespace } from "./codespace";

/** A codespace with one system, and a subsystem for each ID with its paths. */
const codespaceOf = (paths: Record<string, Array<string>>) => ({
	version: 1,
	systems: [
		{
			id: "core",
			name: "Core",
			subsystems: Object.entries(paths).map(([id, its]) => ({ id, name: id, paths: its })),
		},
	],
});

const ownersIn = (paths: Record<string, Array<string>>) => {
	const { ownersOf } = codespaceTopology(codespaceOf(paths));
	return (path: string) => ownersOf(path).map((owner) => owner.subsystem.id);
};

const problemOf = (document: unknown): string | undefined => {
	const text = typeof document === "string" ? document : JSON.stringify(document);
	const reading = readCodespace(text);
	return reading.ok ? undefined : reading.problem;
};

test("codespace: a document of the format is read as it is", () => {
	const document = codespaceOf({ scheduler: ["src/execution/", "docs/retry.md"] });
	expect(readCodespace(JSON.stringify(document))).toEqual({ ok: true, value: document });
});

test("codespace: a path is a file, or a folder with everything under it", () => {
	const ownersOf = ownersIn({ exec: ["src/exec"], docs: ["docs/", "docs/a.md", "README.md"] });

	expect(ownersOf("src/exec")).toEqual(["exec"]);
	expect(ownersOf("src/exec/deep/er.ts")).toEqual(["exec"]);
	expect(ownersOf("src/executor.ts")).toEqual([]);
	expect(ownersOf("other/src/exec/a.ts")).toEqual([]);
	expect(ownersOf("docs/a.md")).toEqual(["docs"]);
	expect(ownersOf("README.md")).toEqual(["docs"]);
	expect(ownersOf("readme.md")).toEqual([]);
});

test("codespace: each subsystem that covers a file owns it, and a longer path doesn't win", () => {
	const ownersOf = ownersIn({ all: ["src"], deep: ["src/a/b"], file: ["src/a/b/c.ts"] });

	expect(ownersOf("src/a/b/c.ts")).toEqual(["all", "deep", "file"]);
	expect(ownersOf("src/a/x.ts")).toEqual(["all"]);
});

test("codespace: a name every object has is an ordinary path", () => {
	expect(ownersIn({ a: ["src"] })("constructor/__proto__")).toEqual([]);
	expect(ownersIn({ a: ["__proto__"] })("__proto__/a.ts")).toEqual(["a"]);
});

test("codespace: the topology lists what the file defines, and the owners' systems", () => {
	const topology = codespaceTopology({
		version: 1,
		systems: [
			{ id: "empty", name: "Empty", subsystems: [] },
			{ id: "core", name: "Core", subsystems: [{ id: "a", name: "A", paths: ["a"] }] },
		],
	});

	expect(topology.systems).toEqual([
		{ id: "empty", name: "Empty" },
		{ id: "core", name: "Core" },
	]);
	expect(topology.subsystems).toEqual([{ id: "a", name: "A", systemId: "core" }]);
	expect(topology.ownersOf("a/b")).toEqual([
		{
			system: { id: "core", name: "Core" },
			subsystem: { id: "a", name: "A", systemId: "core" },
		},
	]);
});

test.each([
	["", "isn't valid JSON"],
	['{\n\t"version": 1\n\t"systems": []\n}', "isn't valid JSON at line 3, column 2"],
	["[secret]", "isn't valid JSON"],
	["\uFEFF{}", "starts with a byte order mark, which JSON doesn't allow"],
	["null", "breaks its format: the document must be object"],
	["{}", "breaks its format: the document must have required property 'version'"],
	[{ version: 1 }, "breaks its format: the document must have required property 'systems'"],
	[
		{ version: 1, systems: [{ id: "a", name: "A" }] },
		"breaks its format: /systems/0 must have required property 'subsystems'",
	],
	[{ version: 0, systems: [] }, "has version 0, and this Mergemap reads version 1"],
	[{ version: 2, shape: "another" }, "has version 2, and this Mergemap reads version 1"],
	[{ version: "1", systems: [] }, "breaks its format: /version must be integer"],
])("codespace: %j is refused with a reason", (document, problem) => {
	expect(problemOf(document)).toBe(problem);
});

const documentOf = (...systems: Array<unknown>) => ({ version: 1, systems });

test("codespace: an ID used twice is refused, in one system or in two", () => {
	const system = { id: "core", name: "Core", subsystems: [{ id: "a", name: "A", paths: [] }] };

	expect(problemOf(documentOf(system, { ...system, subsystems: [] }))).toBe(
		'gives two systems the ID "core"',
	);
	expect(problemOf(documentOf(system, { ...system, id: "other" }))).toBe(
		'gives two subsystems the ID "a"',
	);
	// A system and a subsystem are never mistaken for each other.
	expect(problemOf(documentOf({ ...system, id: "a" }))).toBeUndefined();
});

test.each(["/", "//", "/src", "src//a", "src//", ".", "./src", "src/.", "../src", "src/../a"])(
	"codespace: the path %j is refused",
	(path) => {
		expect(problemOf(codespaceOf({ a: ["ok", path] }))).toContain(
			`has the path ${JSON.stringify(path)}`,
		);
	},
);

test("codespace: a name that only begins with a dot is an ordinary path", () => {
	expect(problemOf(codespaceOf({ a: [".github/", "..a", "a..b/c."] }))).toBeUndefined();
});

test("codespace: with none, a file is grouped by its first two folders", () => {
	expect(["README.md", "docs/a.md", "packages/git/src/deep/blobs.ts"].map(directoryOwner)).toEqual([
		{
			system: { id: "inferred-system:", name: "Repository root" },
			subsystem: {
				id: "inferred-subsystem:",
				name: "Repository root",
				systemId: "inferred-system:",
			},
		},
		{
			system: { id: "inferred-system:docs", name: "docs" },
			subsystem: { id: "inferred-subsystem:docs", name: "docs", systemId: "inferred-system:docs" },
		},
		{
			system: { id: "inferred-system:packages", name: "packages" },
			subsystem: {
				id: "inferred-subsystem:packages/git",
				name: "packages/git",
				systemId: "inferred-system:packages",
			},
		},
	]);
});
