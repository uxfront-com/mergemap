import type { Coverage, SnapshotManifest } from "@mergemap/contracts";
import { expect, test } from "vitest";

import {
	coverageLine,
	dependenciesNote,
	guessedOwners,
	rootCoverages,
	unanalyzed,
	undrawnNote,
} from "./coverage";
import { countsOf } from "./impact";
import { madeUpReview } from "./test-support";

const made = madeUpReview();
const { files, unchangedFiles } = made.manifest;
const changedIds = files.map(({ fileId }) => fileId);
const everyId = [...changedIds, ...unchangedFiles.map(({ fileId }) => fileId)];

const available = { status: "available" } as const;
const coverageOf = (
	scope: Coverage["scope"],
	semantics: Coverage["capabilities"]["semantics"],
): Coverage => ({
	scope,
	capabilities: {
		repository: available,
		syntax: available,
		semantics,
		framework: available,
		verification: available,
	},
});
const reason = "No adapter covers this file.";

/** The made-up review's manifest, with these files not analyzed and every other one analyzed. */
const without = (
	missing: Array<string>,
	status: "unavailable" | "partial" = "unavailable",
): SnapshotManifest => ({
	...made.manifest,
	coverage: everyId.map((fileId) =>
		coverageOf({ kind: "file", fileId }, missing.includes(fileId) ? { status, reason } : available),
	),
});
const countIn = (manifest: SnapshotManifest) => countsOf({ ...made, manifest }).unresolved;

test("C3: with no file analyzed, every changed file is unresolved and no list is called complete", () => {
	const manifest = without(everyId);
	expect([...unanalyzed(manifest)]).toEqual(
		everyId.map((fileId) => [fileId, `Not analyzed. ${reason}`]),
	);
	expect(countIn(manifest)).toBe(files.length);
	expect(dependenciesNote(manifest, new Set(["file_a"]), 0)).toBe("Dependencies weren't analyzed.");
	expect(undrawnNote(manifest, 0)).toBe(
		"Dependencies weren't analyzed, so there may be connections the map doesn't show.",
	);
	// A subsystem that none of the review's files is in has no file to answer for it.
	expect(dependenciesNote(manifest, new Set(), 0)).toBe("Dependencies weren't analyzed.");
});

test("C3: with some files analyzed, no place says that it has no dependencies", () => {
	const manifest = without(["file_a", "file_same"], "partial");
	expect(unanalyzed(manifest).get("file_a")).toBe(`Partly analyzed. ${reason}`);
	// The unchanged file is no changed file to count.
	expect(countIn(manifest)).toBe(1);
	expect(dependenciesNote(manifest, new Set(["file_a", "file_free"]), 2)).toBe(
		"Some files weren't analyzed, so there may be more dependencies.",
	);
	expect(dependenciesNote(manifest, new Set(["file_free"]), 0)).toBe(
		"No dependencies that this change touches were found in the files that were analyzed.",
	);
	expect(dependenciesNote(manifest, new Set(["file_free"]), 1)).toBeUndefined();
	expect(undrawnNote(manifest, 3)).toBe(
		"Some files weren't analyzed, so there may be more connections.",
	);
});

test.each([
	["every file", without([])],
	["only a project root", made.manifest],
	[
		"only a project root, in part",
		{
			...made.manifest,
			coverage: [coverageOf({ kind: "root", path: "." }, { status: "partial", reason })],
		},
	],
])("C3: with %s covered, the sentences and the count stay as they were", (_, manifest) => {
	expect(unanalyzed(manifest).size).toBe(0);
	expect(countIn(manifest)).toBe(0);
	expect(dependenciesNote(manifest, new Set(["file_a"]), 0)).toBe(
		"No dependencies that this change touches",
	);
	expect(dependenciesNote(manifest, new Set(), 0)).toBe("No dependencies that this change touches");
	expect(dependenciesNote(manifest, new Set(["file_a"]), 1)).toBeUndefined();
	expect(dependenciesNote(manifest, new Set(["file_a", "file_same"]), 1)).toBe(
		"Only the dependencies this change touches are listed.",
	);
	expect(undrawnNote(manifest, 0)).toBe("Every connection this change touches is on the map.");
	expect(undrawnNote(manifest, 1)).toBeUndefined();
});

test("C3: a file whose text isn't all here is still unresolved, and counts once", () => {
	const manifest = without(["file_a"]);
	const partial = manifest.files.map((file) =>
		file.fileId === "file_shared" ? file : { ...file, coverage: "partial" as const },
	);
	expect(countIn({ ...manifest, files: partial })).toBe(2);
});

test("a file is in its deepest root, whatever the order, and one in none is named so", () => {
	const [file] = files;
	const at = (fileId: string, newPath: string) => ({ ...file!, fileId, newPath });
	const roots = ["apps", "apps/web", "apps/we"].map((path) =>
		coverageOf({ kind: "root", path }, available),
	);
	for (const coverage of [roots, [...roots].reverse()]) {
		const manifest = {
			...made.manifest,
			files: [at("one", "apps/web/a.ts"), at("two", "apps/b.ts"), at("three", "c.ts")],
			coverage,
		};
		expect(rootCoverages(manifest)).toEqual([
			{ name: "apps", line: "1 changed file · 1 parsed" },
			{ name: "apps/web", line: "1 changed file · 1 parsed" },
			{ name: "No known project root", line: "1 changed file · 1 file-only" },
		]);
	}
});

const reference = (id: string, ...sides: Array<"old" | "new">) => ({
	id,
	kind: "imports" as const,
	sourceFileId: "file_a",
	target: { kind: "unresolved" as const, reference: id },
	status: "unresolved" as const,
	producer: { id: "typescript", version: "0.1.0" },
	anchors: sides.map((side) => ({
		comparisonId: "cmp_1",
		fileId: "file_a",
		blob: "1".repeat(40),
		state: "current" as const,
		target: { kind: "lines" as const, side, startLine: 1, endLine: 1, contextDigest: "" },
	})),
});
test("a reference with no side counts once, and one on the base alone doesn't count", () => {
	const edges = [
		reference("bare"),
		reference("gone", "old"),
		reference("both", "old", "new", "new"),
	];
	expect(coverageLine({ ...without([]), edges })).toMatch(/ · 3 unresolved references$/);
});

test("a place in another file that a reference goes through isn't a reference of its own", () => {
	const edge = reference("called", "new");
	const [anchor] = edge.anchors;
	const through = { ...anchor!, fileId: "file_same" };
	const edges = [{ ...edge, anchors: [anchor!, through, through] }];
	expect(coverageLine({ ...without([]), edges })).toMatch(/ · 1 unresolved reference$/);
});

test("a file whose HTTP calls or routes aren't all known never reads as having no dependencies", () => {
	const all = without([]);
	const manifest = {
		...all,
		coverage: all.coverage.map(({ scope, capabilities }) => ({
			scope,
			capabilities: {
				...capabilities,
				...(scope.kind === "file" &&
					scope.fileId === "file_a" && { framework: { status: "partial" as const, reason } }),
			},
		})),
	};
	const some = "Only part of this was analyzed, so there may be dependencies that aren't listed.";
	expect(dependenciesNote(manifest, new Set(["file_a"]), 0)).toBe(some);
	expect(dependenciesNote(manifest, new Set(), 0)).toBe(some);
	expect(dependenciesNote(manifest, new Set(["file_a"]), 1)).toBeUndefined();
	expect(dependenciesNote(manifest, new Set(["file_free"]), 0)).toBe(
		"No dependencies that this change touches",
	);
});

test("C3: owners read from the folders are called a guess, with the problem when there is one", () => {
	const guess =
		"The systems and subsystems are a guess from the folders, since this revision has no usable codespace.json.";
	const codespace = { source: "codespace" } as const;
	const directories = { source: "directories" } as const;
	const problem = "It gives two systems the ID a.";
	expect(guessedOwners({ ownership: { base: codespace, head: directories } })).toBe(guess);
	expect(guessedOwners({ ownership: { base: codespace, head: { ...directories, problem } } })).toBe(
		`${guess} ${problem}`,
	);
	expect(guessedOwners({ ownership: { base: directories, head: codespace } })).toBeUndefined();
	expect(guessedOwners({})).toBeUndefined();
});
