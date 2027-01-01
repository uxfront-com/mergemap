import { mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

import { beforeEach, expect, test } from "vitest";

import type { AnalyzerMessage, FactsMessage, SpannedEdge } from "../packages/contracts/src";
import { temporaryFolder, useHome, write } from "../packages/git/src/test-support";
import { changeProblems, foldersIn, problemsOf, readCase } from "./conformance";
import type { Case, Expected } from "./conformance";
import { askAboutHead, buildTime, shipped, snapshotOf, withToy } from "./engine";
import { languagesFolder } from "./fixtures";

const root = join(import.meta.dirname, "..");

/** Each folder of cases, and the engine that has the adapter they're for. */
const suites = [
	...foldersIn(root, languagesFolder).map((folder) => ({ folder, engine: shipped })),
	// A made-up language, which only the test build of the engine reads.
	{ folder: "tests/conformance/toy", engine: withToy },
];
const cases = suites.flatMap(({ folder, engine }) =>
	foldersIn(root, folder).map((name) => [name, engine] as const),
);

beforeEach(() => {
	useHome();
});

test.each(cases)("%s", { timeout: buildTime }, async (name, engine) => {
	const read = readCase(root, name);
	const problems = problemsOf(read, await askAboutHead(read.head, engine, read.indexes));
	if (read.base !== undefined) {
		const { manifest } = await snapshotOf(read.base, read.head, engine, read.indexes);
		problems.push(...changeProblems(read, manifest));
	}
	expect(problems).toEqual([]);
});

const component = `${languagesFolder}/typescript/facts-vue`;
const gap = `${languagesFolder}/typescript/gap-generated-config`;

/** The first item of a list that has to have one. */
function first<T>(items: Array<T>): T {
	const [item] = items;
	if (item === undefined) {
		throw new Error("There is nothing to plant the fault in.");
	}
	return item;
}

const linkTo = (link: SpannedEdge, fileId: string): SpannedEdge => ({
	...link,
	edge: { ...link.edge, target: { kind: "file", fileId } },
});

// Each fault is one change to the engine's real answer, in one file.
test.each<{
	fault: string;
	name?: string;
	file?: string;
	plant: (facts: FactsMessage, messages: Array<AnalyzerMessage>, read: Case) => void;
	detail: string;
}>([
	{
		fault: "a span one byte off",
		plant: ({ declarations }) => {
			first(declarations).span.end -= 1;
		},
		detail: "has the declaration value `beds` at line 3",
	},
	{
		fault: "a link to the wrong file",
		plant: ({ edges }) => {
			edges.push(linkTo(first(edges.splice(0)), "Garden.vue"));
		},
		detail: "to Garden.vue, resolved",
	},
	{
		fault: "a missing fact",
		plant: ({ declarations }) => {
			declarations.shift();
		},
		detail: "lacks the declaration value `beds` at line 3",
	},
	{
		fault: "a missing reference",
		plant: ({ references }) => {
			references.pop();
		},
		detail: "lacks the reference call `sprout` at line 9",
	},
	{
		fault: "a missing link",
		plant: ({ edges }) => {
			edges.shift();
		},
		detail: "lacks the link imports from Garden.vue to sprout.ts, resolved, at line 7",
	},
	{
		fault: "an extra fact",
		plant: ({ declarations }) => {
			declarations.push({ ...first(declarations), name: "weeds" });
		},
		detail: "has the declaration value `weeds`",
	},
	{
		fault: "a fact given twice",
		plant: ({ declarations }) => {
			declarations.push(first(declarations));
		},
		detail: "has the declaration value `beds`",
	},
	{
		fault: "an extra link",
		plant: ({ edges }) => {
			edges.push(linkTo(first(edges), "Garden.vue"));
		},
		detail: "has the link imports from Garden.vue to Garden.vue",
	},
	{
		fault: "a link at the place of another fact",
		plant: ({ edges, declarations }) => {
			first(edges).spans = [first(declarations).span];
		},
		detail: "has the link imports from Garden.vue to sprout.ts, resolved, at line 3",
	},
	{
		fault: "a link of another kind",
		plant: ({ edges }) => {
			first(edges).edge.kind = "calls";
		},
		detail: "has the link calls from Garden.vue to sprout.ts",
	},
	{
		fault: "a link that says it starts at another file",
		plant: ({ edges }) => {
			first(edges).edge.sourceFileId = "sprout.ts";
		},
		detail: "has the link imports from sprout.ts to sprout.ts",
	},
	{
		fault: "a link at no place",
		plant: ({ edges }) => {
			edges.push({ ...first(edges), spans: [] });
		},
		detail: "at no place in the text",
	},
	{
		fault: "a file with no coverage",
		plant: (_, messages) => {
			const at = messages.findIndex(
				(it) =>
					it.type === "coverage" &&
					it.coverage.scope.kind === "file" &&
					it.coverage.scope.fileId === "Garden.vue",
			);
			messages.splice(at, 1);
		},
		detail: 'lacks the coverage syntax "available", semantics "available"',
	},
	{
		// The case is changed to agree, so only the rule on gaps is left to catch it.
		fault: "a gap reported as `available`",
		name: gap,
		file: "app/page.ts",
		plant: (_, messages, { expected }) => {
			for (const it of messages) {
				if (
					it.type === "coverage" &&
					it.coverage.scope.kind === "file" &&
					it.coverage.scope.fileId === "app/page.ts"
				) {
					it.coverage.capabilities.semantics = { status: "available" };
				}
			}
			expected.files["app/page.ts"] = {
				...expected.files["app/page.ts"],
				syntax: "available",
				semantics: "available",
			};
		},
		detail: 'hides a gap: it has 2 unresolved, and its semantics say "available"',
	},
	{
		fault: "a gap with another count",
		name: gap,
		file: "app/page.ts",
		plant: ({ edges }) => {
			edges.pop();
		},
		detail: "hides a gap: it has 1 unresolved",
	},
	{
		fault: "a file the case doesn't list",
		plant: (_, __, { expected }) => {
			delete expected.files["Garden.vue"];
		},
		detail: "isn't in the `files` of expected.json",
	},
	{
		fault: "a file the case doesn't hold",
		plant: (_, __, { head }) => {
			delete head["Garden.vue"];
		},
		detail: "isn't in source/head/",
	},
	{
		fault: "a text that is on its line twice",
		plant: (_, __, { expected }) => {
			expected.files["Garden.vue"]?.references?.push({
				kind: "call",
				name: "s",
				line: 9,
				text: "s",
			});
		},
		detail: `the case's text "s" has to start on line 9 once, and starts there 5 times`,
	},
	{
		fault: "a text that isn't on its line",
		plant: (_, __, { expected }) => {
			first(expected.files["Garden.vue"]?.declarations ?? []).line = 4;
		},
		detail: `the case's text "beds = 3" has to start on line 4 once, and starts there 0 times`,
	},
])(
	"$fault is a problem that names the case and the file",
	{ timeout: buildTime },
	async ({ name = component, file = "Garden.vue", plant, detail }) => {
		const read = readCase(root, name);
		const messages = await askAboutHead(read.head, shipped);
		expect(problemsOf(read, messages)).toEqual([]);
		const facts = messages.flatMap((it) => (it.type === "facts" && it.fileId === file ? [it] : []));
		plant(first(facts), messages, read);

		const problems = problemsOf(read, messages);
		expect(problems.map(({ detail: found }) => found).join("\n")).toContain(detail);
		for (const problem of problems) {
			expect(problem).toMatchObject({ case: name, file });
		}
	},
);

const fileOf = ({ files }: Expected) => first(Object.values(files));

const edgeOf = (messages: Array<AnalyzerMessage>) =>
	first(messages.flatMap((it) => (it.type === "facts" ? it.edges : [])));

test(
	"a case holds what it says of `framework` and of the places an edge goes through",
	{ timeout: buildTime },
	async () => {
		const read = readCase(root, `${languagesFolder}/services/no-handler`);
		const answer = await askAboutHead(read.head, shipped);
		const problemsWith = (
			change: (messages: Array<AnalyzerMessage>, expected: Expected) => void,
		) => {
			const [messages, expected] = structuredClone([answer, read.expected] as const);
			change(messages, expected);
			return problemsOf({ ...read, expected }, messages).map(({ detail }) => detail);
		};
		const reason = "1 HTTP call has no handler that was read.";
		expect(problemsWith(() => {})).toEqual([]);

		const all = `syntax "available", semantics "available"`;
		expect(problemsWith((_, expected) => (fileOf(expected).framework = "available"))).toEqual([
			`lacks the coverage ${all}, framework "available"`,
			`has the coverage ${all}, framework "partial: ${reason}", which the case doesn't list`,
		]);
		// A case that says nothing of it is as it was.
		expect(problemsWith((_, expected) => delete fileOf(expected).framework)).toEqual([]);

		const through = "through openapi.yaml at line 7";
		expect(problemsWith((messages) => delete edgeOf(messages).via)).toEqual([
			expect.stringMatching(new RegExp(`^lacks the link http .* ${through}`)),
			expect.not.stringContaining(through),
		]);
		expect(
			problemsWith((_, expected) => {
				for (const { edges = [] } of fileOf(expected).references ?? []) {
					delete edges[0]?.via;
				}
			}),
		).toEqual([
			expect.not.stringContaining(through),
			expect.stringMatching(new RegExp(`^has the link http .* ${through}`)),
		]);

		// The gap is the framework's own to say, whatever the case accepts.
		const silent = problemsWith((messages, expected) => {
			fileOf(expected).framework = "available";
			for (const it of messages) {
				if (it.type === "coverage") {
					it.coverage.capabilities.framework = { status: "available" };
				}
			}
		});
		expect(silent).toEqual([
			'hides a gap: it has 1 unresolved, and its framework says "available"',
		]);
	},
);

test("a file that only the case, its project or the answer knows is a problem", () => {
	const covered = { syntax: "available", semantics: "available" };
	const read: Case = {
		name: "made-up",
		expected: { about: "Nothing.", files: { "listed.txt": covered }, roots: {} },
		head: { "held.txt": "" },
	};
	const answer = { requestId: "req_1", side: "new" } as const;
	const available = { status: "available" } as const;
	const problems = problemsOf(read, [
		{
			type: "facts",
			...answer,
			fileId: "facts.txt",
			producer: { id: "made-up", version: "1" },
			declarations: [],
			references: [],
			edges: [],
		},
		{
			type: "coverage",
			...answer,
			coverage: {
				scope: { kind: "file", fileId: "covered.txt" },
				capabilities: {
					repository: available,
					syntax: available,
					semantics: available,
					framework: available,
					verification: available,
				},
			},
		},
		{ type: "complete", requestId: "req_1", analyzers: [] },
	]);
	expect(problems.map(({ file, detail }) => `${file} ${detail}`)).toEqual([
		"held.txt isn't in the `files` of expected.json",
		"listed.txt isn't in source/head/",
		"facts.txt isn't in source/head/",
		"covered.txt isn't in source/head/",
	]);
});

test("a project root that says something else is a problem", { timeout: buildTime }, async () => {
	const read = readCase(root, `${languagesFolder}/typescript/nested-roots`);
	const messages = await askAboutHead(read.head, shipped);
	read.expected.roots = {
		shop: { syntax: "available", semantics: "partial: Why." },
		gone: first(Object.values(read.expected.roots)),
	};
	const problems = problemsOf(read, messages);
	expect(problems.map(({ file, detail }) => `${file}: ${detail}`)).toEqual([
		`shop: lacks the root's coverage syntax "available", semantics "partial: Why."`,
		`shop: has the root's coverage syntax "available", semantics "available", which the case doesn't list`,
		`gone: lacks the root's coverage syntax "available", semantics "available"`,
		`shop/admin: has the root's coverage syntax "available", semantics "available", which the case doesn't list`,
	]);
});

test("an answer that isn't whole is a problem", { timeout: buildTime }, async () => {
	const read = readCase(root, component);
	const messages = await askAboutHead(read.head, shipped);
	for (const cut of [messages.slice(0, -1), []]) {
		expect(problemsOf(read, cut)).toEqual([
			{
				case: component,
				file: "source/head",
				detail: expect.stringContaining("has no whole answer"),
			},
		]);
	}
});

test("a dependency falsely shown as removed is a problem", { timeout: buildTime }, async () => {
	const read = readCase(root, `${languagesFolder}/typescript/change-not-parsed`);
	const { manifest } = await snapshotOf(read.base ?? {}, read.head);
	expect(changeProblems(read, manifest)).toEqual([]);
	const { oldStatus: _, ...edge } = first(manifest.edges);
	const removed = { ...manifest, edges: [{ ...edge, status: "resolved" as const }] };
	const [on, end] = [{ case: read.name, file: "a.ts" }, "on old"];
	expect(changeProblems(read, removed)).toEqual([
		{
			...on,
			detail: `lacks the edge of the review imports to b.ts, resolved before and unresolved, ${end}`,
		},
		{
			...on,
			detail: `has the edge of the review imports to b.ts, resolved, ${end}, which the case doesn't list`,
		},
	]);
});

test("a case that is missing a part is refused", () => {
	const folder = temporaryFolder();
	mkdirSync(join(folder, "empty"));
	expect(() => foldersIn(folder, "empty")).toThrow("empty holds no case.");

	const whole = { about: "Nothing.", files: {}, roots: {} };
	const inCase = (path: string, content: string | Buffer) => write(folder, `case/${path}`, content);
	inCase("source/head/a.txt", "a\n");
	inCase("expected.json", JSON.stringify({ ...whole, roots: undefined }));
	expect(() => readCase(folder, "case")).toThrow("case/expected.json has no `roots`.");
	inCase("expected.json", JSON.stringify({ ...whole, change: [] }));
	expect(() => readCase(folder, "case")).toThrow("needs a `change` with a source/base/");
	inCase("source/base/a.txt", "a\n");
	inCase("expected.json", JSON.stringify(whole));
	expect(() => readCase(folder, "case")).toThrow("needs a `change` with a source/base/");
	inCase("expected.json", JSON.stringify({ ...whole, change: [] }));
	expect(readCase(folder, "case").base).toEqual({ "a.txt": "a\n" });
	inCase("source/head/a.txt", Buffer.from([0xff]));
	expect(() => readCase(folder, "case")).toThrow("case/source/head/a.txt isn't UTF-8 text.");
});

test("the checks name no language, extension or adapter", { timeout: buildTime }, async () => {
	const checks = readFileSync(join(root, "tests/conformance.ts"), "utf8")
		.toLowerCase()
		// A case's own file, whatever its language.
		.replaceAll("expected.json", "");
	for (const { folder, engine } of suites) {
		const last = (await askAboutHead({}, engine)).at(-1);
		const adapters = last?.type === "complete" ? last.analyzers.map(({ id }) => id) : [];
		// A kind of file is the language's own when a case expects a fact in one.
		const extensions = foldersIn(root, folder).flatMap((name) =>
			Object.entries(readCase(root, name).expected.files).flatMap(([path, file]) =>
				file.declarations !== undefined || file.references !== undefined
					? [path.slice(path.lastIndexOf("."))]
					: [],
			),
		);
		expect(adapters).not.toEqual([]);
		expect(extensions).not.toEqual([]);
		for (const name of [basename(folder), ...adapters]) {
			expect(checks).not.toMatch(new RegExp(String.raw`\b${name}\b`));
		}
		for (const extension of extensions) {
			expect(checks).not.toMatch(new RegExp(`\\${extension}\\b`));
		}
	}
});

test(
	"an edge from a file the case lists none for is a problem",
	{ timeout: buildTime },
	async () => {
		const read = readCase(root, `${languagesFolder}/typescript/change-removed`);
		const { manifest } = await snapshotOf(read.base ?? {}, read.head);
		read.expected.change = [];
		expect(changeProblems(read, manifest).map(({ file }) => file)).toEqual(["a.ts"]);
	},
);

test("a review is read by its files, sides and names", { timeout: buildTime }, async () => {
	const read = readCase(root, `${languagesFolder}/typescript/change-removed`);
	const { manifest } = await snapshotOf(read.base ?? {}, read.head);
	const edge = first(manifest.edges);
	expect(changeProblems(read, { ...manifest, edges: [] })).toEqual([
		{ case: read.name, file: "a.ts", detail: expect.stringContaining("lacks the edge") },
	]);

	// Two anchors on one side are one side, and a deleted file goes by its path on the base.
	const deleted = {
		...manifest,
		files: manifest.files.map((file) => ({ ...file, newPath: null })),
		edges: [{ ...edge, anchors: [...edge.anchors, ...edge.anchors] }],
	};
	expect(changeProblems(read, deleted)).toEqual([]);

	const target = { kind: "unresolved" as const, reference: "./gone" };
	const { to: _, ...listed } = first(read.expected.change ?? []);
	const leading = { ...manifest, edges: [{ ...edge, target }] };
	const named = (reference: string): Case => ({
		...read,
		expected: { ...read.expected, change: [{ ...listed, reference }] },
	});
	expect(changeProblems(named("./gone"), leading)).toEqual([]);
	expect(changeProblems(named("./lost"), leading)).toHaveLength(2);
});

test("a project root covered twice is a problem", { timeout: buildTime }, async () => {
	const read = readCase(root, component);
	const messages = await askAboutHead(read.head, shipped);
	const twice = messages.filter(
		(it) => it.type === "coverage" && it.coverage.scope.kind === "root",
	);
	const problems = problemsOf(read, [...twice, ...messages]);
	expect(problems).toEqual([
		{ case: component, file: "", detail: expect.stringContaining("has the root's coverage") },
	]);
});
