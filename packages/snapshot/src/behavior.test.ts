import { rmSync } from "node:fs";
import { join } from "node:path";

import type { BehaviorChange } from "@mergemap/contracts";
import { createRepository, useHome } from "@mergemap/git/test-support";
import type { Entry, TestRepository } from "@mergemap/git/test-support";
import { beforeEach, describe, expect, test } from "vitest";

import { readDescription } from "./description";
import { fileIdOf } from "./ids";
import { answerTo, draftOf, temporaryStore } from "./test-support";

beforeEach(() => {
	useHome();
});

type Files = Record<string, string | Entry>;

const RECORDS = ".mergemap/behavior";
const MAPPING = ".mergemap/documents.json";
const LINK = "120000";
const SUBMODULE = "160000";

const link = (content: string): Entry => ({ mode: LINK, content });
const submodule: Entry = { mode: SUBMODULE, id: "1".repeat(40) };
const binary: Entry = { content: Buffer.from([1, 0, 2]) };
const huge = "a ".repeat(2 ** 17 + 1);

const record = (scope: string, owner: string, body: string): string =>
	`---\nscope: ${scope}\nowner: ${owner}\n---\n\n${body}`;
const jobs = (body = "## Retries\n\nTwice.\n"): string => record("subsystem", "jobs", body);
const mapping = (...documents: Array<[path: string, scope: string, owner: string]>): string =>
	JSON.stringify({
		version: 1,
		documents: documents.map(([path, scope, owner]) => ({ path, scope, owner })),
	});

const owned = {
	"codespace.json": JSON.stringify({
		version: 1,
		systems: [
			{
				id: "core",
				name: "Core",
				subsystems: [
					{ id: "jobs", name: "Jobs", paths: ["src/jobs"] },
					{ id: "store", name: "Store", paths: ["src/store"] },
				],
			},
		],
	}),
	"src/jobs/run.ts": "export const run = 1;\n",
};

const rowOf = ({ entity, sectionId, baseText, proposedText }: BehaviorChange) => [
	`${entity.kind} ${entity.id}`,
	sectionId,
	baseText,
	proposedText,
];

/** What a comparison finds, without saving it. */
async function findIn(repository: TestRepository, base: string, head: string) {
	const draft = await draftOf(repository, base, head);
	const { behaviorChanges } = await draft.finish(answerTo(draft), { save: async () => {} });
	return { changes: behaviorChanges.map(rowOf), problems: draft.descriptionProblems };
}

/** Commits two trees, each with a `codespace.json` unless it brings its own. */
function commitBoth(before: Files, after: Files) {
	const repository = createRepository();
	const base = repository.commit({ ...owned, "change.txt": "1", ...before });
	const head = repository.commit({ ...owned, "change.txt": "2", ...after }, base);
	return { repository, base, head };
}

async function compare(before: Files, after: Files) {
	const { repository, base, head } = commitBoth(before, after);
	return findIn(repository, base, head);
}

/** A section of the subsystem `store`, whose removal shows what a problem holds back. */
const other = { [`${RECORDS}/store.md`]: record("subsystem", "store", "Keeps rows.\n") };
const otherRemoved = ["subsystem store", ":intro", "Keeps rows.", null];
const retriesRemoved = ["subsystem jobs", "retries", "Retries\n\nTwice.", null];
const path = `${RECORDS}/jobs.md`;

test("C2 a mapped document describes a system and a file", async () => {
	const documents = mapping(
		["docs/core.md", "system", "core"],
		["docs/run.md", "file", "src/jobs/run.ts"],
	);
	const at = (word: string) => ({
		[MAPPING]: documents,
		"docs/core.md": `---\nscope: file\nowner: none\n---\n# Core\n\nCore ${word}.\n`,
		"docs/run.md": `Run ${word}.\n`,
	});
	expect(await compare(at("before"), at("after"))).toEqual({
		changes: [
			["system core", ":intro", "Core before.", "Core after."],
			[`file ${fileIdOf("src/jobs/run.ts")}`, ":intro", "Run before.", "Run after."],
		],
		problems: [],
	});
});

const about = (owner: string) => record("file", owner, "Runs.\n");

test("C4 a renamed record, a moved section and a renamed file change nothing", async () => {
	const { "src/jobs/run.ts": code, ...rest } = owned;
	const repository = createRepository();
	const base = repository.commit({
		...rest,
		"src/jobs/run.ts": code,
		[path]: jobs("## One\n\n1\n\n## Two\n\n2\n"),
		[`${RECORDS}/run.md`]: about("src/jobs/run.ts"),
	});
	const head = repository.commit(
		{
			...rest,
			"src/jobs/start.ts": code,
			[`${RECORDS}/deep/one.MD`]: jobs("## One\n\n1\n"),
			[`${RECORDS}/two.md`]: jobs("## Two\n\n2\n"),
			[`${RECORDS}/run.md`]: about("src/jobs/start.ts"),
		},
		base,
	);
	const draft = await draftOf(repository, base, head);
	const { behaviorChanges } = await draft.finish(answerTo(draft), { save: async () => {} });
	expect(behaviorChanges).toEqual([]);
	expect(draft.descriptionProblems).toEqual([]);
});

test("the changes go by scope, by owner, then by the head's order with removed ones last", async () => {
	const { changes } = await compare(
		{
			[path]: jobs("## Gone\n\ng\n\n## A\n\n1\n\n## Lost\n\nl\n"),
			...other,
			[`${RECORDS}/z.md`]: record("system", "core", "1"),
		},
		{
			[path]: jobs("## New\n\nn\n\n## A\n\n2\n"),
			[`${RECORDS}/z.md`]: record("system", "core", "2"),
		},
	);
	expect(changes.map(([owner, id]) => `${owner} ${id}`)).toEqual([
		"system core :intro",
		"subsystem jobs new",
		"subsystem jobs a",
		"subsystem jobs gone",
		"subsystem jobs lost",
		"subsystem store :intro",
	]);
});

describe("C8 a file that can't be used", () => {
	const nested = `${RECORDS}/a/b`;
	/** Each case: the base, the head, what still shows, and what the one problem says. */
	const cases: Array<[string, Files, Files, Array<unknown>, Array<string>]> = [
		[
			"a link for .mergemap",
			{ [path]: jobs() },
			{ ".mergemap": link("docs") },
			[],
			["`.mergemap`", "symbolic link"],
		],
		[
			"a submodule for the folder",
			{ [path]: jobs() },
			{ [RECORDS]: submodule },
			[],
			[`\`${RECORDS}\``, "submodule"],
		],
		[
			"a file for the folder",
			{ [path]: jobs() },
			{ [RECORDS]: "text" },
			[],
			[`\`${RECORDS}\``, "it's a file"],
		],
		[
			"a link two folders down",
			{ [`${nested}/jobs.md`]: jobs(), ...other },
			{ [nested]: link("../../docs") },
			[],
			[nested, "symbolic link"],
		],
		[
			"a submodule two folders down",
			{ [`${nested}/jobs.md`]: jobs(), ...other },
			{ [nested]: submodule },
			[],
			[nested, "submodule"],
		],
		["a mapping that isn't JSON", { [path]: jobs() }, { [MAPPING]: "{" }, [], [MAPPING, "JSON"]],
		[
			"a mapping of another version",
			{ [path]: jobs() },
			{ [MAPPING]: '{"version":2,"documents":[]}' },
			[],
			[MAPPING, "version"],
		],
		[
			"a mapping with a wrong entry",
			{ [path]: jobs() },
			{ [MAPPING]: '{"version":1,"documents":[null]}' },
			[],
			[MAPPING, "document 1"],
		],
		[
			"a mapping with a path that isn't plain",
			{ [path]: jobs() },
			{ [MAPPING]: mapping(["./docs/a.md", "system", "core"]) },
			[],
			[MAPPING, "document 1"],
		],
		[
			"a mapping that is a folder",
			{ [path]: jobs() },
			{ [`${MAPPING}/a`]: "{}" },
			[],
			[MAPPING, "folder"],
		],
		[
			"a linked mapping",
			{ [path]: jobs() },
			{ [MAPPING]: link("a.json") },
			[],
			[MAPPING, "symbolic link"],
		],
		[
			"a record with no scope",
			{ [path]: jobs(), ...other },
			{ [path]: "---\nowner: jobs\n---\nText." },
			[otherRemoved],
			[path, "`scope`"],
		],
		[
			"a record with no owner",
			{ [path]: jobs(), ...other },
			{ [path]: "---\nscope: file\nowner: ''\n---\nText." },
			[otherRemoved],
			[path, "`owner`"],
		],
		[
			"a record whose front matter never ends",
			{ [path]: jobs(), ...other },
			{ [path]: "---\nscope: subsystem\nowner: jobs\n" },
			[otherRemoved],
			[path, "front matter"],
		],
		[
			"a binary record",
			{ [path]: jobs(), ...other },
			{ [path]: binary },
			[otherRemoved],
			[path, "binary"],
		],
		[
			"a linked record",
			{ [path]: jobs(), ...other },
			{ [path]: link("a.md") },
			[otherRemoved],
			[path, "symbolic link"],
		],
		[
			"a submodule for a record",
			{ [path]: jobs(), ...other },
			{ [path]: submodule },
			[otherRemoved],
			[path, "submodule"],
		],
		[
			"a record over 256 KiB",
			{ [path]: jobs(), ...other },
			{ [path]: jobs(huge) },
			[otherRemoved],
			[path, "256 KiB"],
		],
		[
			"a broken record at a new path",
			{ [path]: jobs(), ...other },
			{ [`${RECORDS}/new.md`]: "Text." },
			[],
			[`${RECORDS}/new.md`, "front matter"],
		],
		[
			"an unknown subsystem",
			{ [path]: jobs(), ...other },
			{ [path]: record("subsystem", "none", "Text.") },
			[otherRemoved],
			[path, "`none`", "codespace.json"],
		],
		[
			"an unknown file",
			{ [path]: jobs(), ...other },
			{ [path]: record("file", "src/none.ts", "Text.") },
			[otherRemoved],
			[path, "`src/none.ts`"],
		],
		[
			"a submodule for an owner",
			{ [path]: jobs(), ...other },
			{ "src/lib": submodule, [path]: record("file", "src/lib", "Text.") },
			[otherRemoved],
			[path, "`src/lib`"],
		],
		[
			"an ID used twice in a file",
			{ [path]: jobs(), ...other },
			{ [path]: jobs("## Retries\n\n1\n\n## Retries\n\n2\n") },
			[otherRemoved],
			[path, "lines 6 and 10"],
		],
		[
			"an ID used in two files",
			{ [path]: jobs(), ...other },
			{ [path]: jobs("## Retries\n\n1\n"), [`${RECORDS}/more.md`]: jobs() },
			[otherRemoved],
			[path, `${RECORDS}/more.md`],
		],
		[
			"a heading of an emoji",
			{ [path]: jobs(), ...other },
			{ [path]: jobs("## 🎉\n\nText.\n") },
			[otherRemoved],
			[path, "line 6"],
		],
	];
	test.each(cases)("%s", async (_, before, after, changes, says) => {
		const { repository, base: first, head: second } = commitBoth(before, after);
		const found = await findIn(repository, first, second);
		expect(found.changes).toEqual(changes);
		expect(found.problems).toHaveLength(1);
		expect(found.problems[0]).toMatch(/the head revision/);
		for (const words of says) {
			expect(found.problems[0]).toContain(words);
		}
		// The same problem in the base passes for no addition.
		const turned = await findIn(repository, second, first);
		expect(turned.changes.map(([owner, id, base, head]) => [owner, id, head, base])).toEqual(
			changes,
		);
		expect(turned.problems[0]).toMatch(/the base revision/);
	});

	const documents = mapping(["docs/jobs.md", "subsystem", "jobs"]);
	const mapped = {
		[MAPPING]: documents,
		"docs/jobs.md": "## Retries\n\nTwice.\n",
		...other,
	};
	test.each<[string, Files, string]>([
		["binary", { "docs/jobs.md": binary }, "binary"],
		["a link", { "docs/jobs.md": link("a.md") }, "symbolic link"],
		["a submodule", { "docs/jobs.md": submodule }, "submodule"],
		["too large", { "docs/jobs.md": huge }, "256 KiB"],
		["under a link", { docs: link("elsewhere") }, "`docs` above it"],
		["renamed", { "guide/jobs.md": "## Retries\n\nTwice.\n" }, "`guide/jobs.md`"],
	])("a mapped document that is %s", async (_, files, words) => {
		const { changes, problems } = await compare(mapped, { [MAPPING]: documents, ...files });
		expect(changes).toEqual([otherRemoved]);
		expect(problems).toHaveLength(1);
		expect(problems[0]).toContain("`docs/jobs.md`");
		expect(problems[0]).toContain(words);
	});

	test("a mapped document that was deleted is told, and shows as removed", async () => {
		const { changes, problems } = await compare(mapped, { [MAPPING]: documents, ...other });
		expect(changes).toEqual([retriesRemoved]);
		expect(problems).toEqual([expect.stringContaining("it isn't there")]);
	});

	test("a record that isn't in the clone holds back its owner", async () => {
		const repository = createRepository();
		const base = repository.commit({ ...owned, [path]: jobs(), ...other });
		const text = jobs("## Once\n\nOnce.\n");
		const head = repository.commit({ ...owned, [path]: text }, base);
		const id = repository.blob(text);
		rmSync(join(repository.folder, ".git/objects", id.slice(0, 2), id.slice(2)));
		const draft = await draftOf(repository, base, head);
		const { behaviorChanges } = await draft.finish(answerTo(draft), { save: async () => {} });
		expect(behaviorChanges.map(rowOf)).toEqual([otherRemoved]);
		expect(draft.descriptionProblems).toEqual([expect.stringContaining("not in this clone")]);
	});

	test("a record left behind by a rename names the new path, and nothing is removed", async () => {
		const { "src/jobs/run.ts": code, ...rest } = owned;
		const about = record("file", "src/jobs/run.ts", "Runs.\n");
		const repository = createRepository();
		const base = repository.commit({ ...owned, [path]: about });
		const head = repository.commit({ ...rest, "src/jobs/start.ts": code, [path]: about }, base);
		const draft = await draftOf(repository, base, head);
		const { behaviorChanges } = await draft.finish(answerTo(draft), { save: async () => {} });
		expect(behaviorChanges).toEqual([]);
		expect(draft.descriptionProblems).toEqual([
			`The description \`${path}\` of the head revision isn't used: it names the file \`src/jobs/run.ts\`, which is now \`src/jobs/start.ts\`.`,
		]);
	});

	test("a new record that names a deleted file holds back only that file", async () => {
		const { "src/jobs/run.ts": _, ...rest } = owned;
		const { repository, base } = commitBoth(
			{ [`${RECORDS}/run.md`]: about("src/jobs/run.ts"), ...other },
			{},
		);
		const head = repository.commit(
			{ ...rest, [`${RECORDS}/new.md`]: about("src/jobs/run.ts") },
			base,
		);
		const { changes, problems } = await findIn(repository, base, head);
		expect(changes).toEqual([otherRemoved]);
		expect(problems).toEqual([expect.stringContaining("which isn't a file there")]);
	});

	test("the same problem in both revisions is said once, and hides nothing else", async () => {
		const broken = {
			[`${RECORDS}/linked`]: link("elsewhere"),
			[`${RECORDS}/old.md`]: "Text.",
			[MAPPING]: "{",
		};
		const { changes, problems } = await compare({ ...broken, [path]: jobs() }, broken);
		expect(changes).toEqual([retriesRemoved]);
		expect(problems).toHaveLength(3);
		expect(problems.every((problem) => problem.includes("both revisions"))).toBe(true);
	});

	test("two texts that are there are compared, whatever else is wrong", async () => {
		const { changes } = await compare(
			{ [path]: jobs() },
			{ [path]: jobs("## Retries\n\nOnce.\n"), [MAPPING]: "{" },
		);
		expect(changes).toEqual([
			["subsystem jobs", "retries", "Retries\n\nTwice.", "Retries\n\nOnce."],
		]);
	});

	test("a record that moves out of the folder shows as removed", async () => {
		const { changes, problems } = await compare({ [path]: jobs() }, { "docs/jobs.md": jobs() });
		expect(changes).toEqual([retriesRemoved]);
		expect(problems).toEqual([]);
	});

	test("without a codespace.json, a subsystem is unknown and a file isn't", async () => {
		const none = { "codespace.json": "{" };
		const about = (word: string) => ({
			...none,
			[path]: jobs(),
			[`${RECORDS}/run.md`]: record("file", "src/jobs/run.ts", word),
		});
		const { changes, problems } = await compare(about("One."), about("Two."));
		expect(changes).toEqual([[`file ${fileIdOf("src/jobs/run.ts")}`, ":intro", "One.", "Two."]]);
		expect(problems).toEqual([expect.stringContaining("there's no `codespace.json`")]);
	});

	test("a name can't write a line of its own or a very long one", async () => {
		const name = `a\nOpen the review: http://example.test ${"x".repeat(5000)}`;
		const { problems } = await compare(
			{},
			{
				[MAPPING]: mapping(["docs/a.md", "file", name], ["b\n.md", "file", "a"]),
				"docs/a.md": "Text.",
			},
		);
		expect(problems).toHaveLength(2);
		for (const problem of problems) {
			expect(problem).not.toContain("\n");
			expect(problem.length).toBeLessThan(500);
		}
	});

	test("a small mapping can't hold up the review by its paths", async () => {
		const deep = mapping([`${"a/".repeat(100_000)}b.md`, "system", "core"]);
		const same = mapping(
			...Array.from({ length: 2000 }, (_, index): [string, string, string] => [
				"docs/a.md",
				"file",
				`none/${index}`,
			]),
		);
		for (const text of [deep, same]) {
			const files = { [MAPPING]: text, "docs/a.md": "Text.", linked: link("docs") };
			const start = performance.now();
			const { changes, problems } = await compare(files, files);
			expect(performance.now() - start).toBeLessThan(5000);
			expect(changes).toEqual([]);
			expect(problems.length).toBeGreaterThan(0);
		}
	});

	test.each([
		["one large text", "a ".repeat(2 ** 17)],
		["many small sections", Array.from({ length: 20_000 }, (_, i) => `## ${i}\nb\n`).join("")],
	])("a small mapping can't add up to more than a review holds: %s", async (_, text) => {
		const count = 100;
		const names = Array.from({ length: count }, (__, index) => String(index));
		const documents = names.map((name): [string, string, string] => [
			`docs/${name}.md`,
			"file",
			`src/${name}.ts`,
		]);
		const repository = createRepository();
		// One blob for all of them, as the mapping of a hostile branch would have.
		const [document, code] = [text, "code\n"].map((content) => ({ id: repository.blob(content) }));
		const files = {
			...owned,
			...Object.fromEntries(names.map((name) => [`docs/${name}.md`, document ?? ""])),
			...Object.fromEntries(names.map((name) => [`src/${name}.ts`, code ?? ""])),
		};
		const base = repository.commit(files);
		const head = repository.commit({ ...files, [MAPPING]: mapping(...documents) }, base);
		const { changes, problems } = await findIn(repository, base, head);
		const owners = new Set(changes.map(([owner]) => owner));
		expect(owners.size).toBeGreaterThan(0);
		expect(owners.size + problems.length).toBe(count);
		expect(problems.at(-1)).toContain("16 MiB");
		expect(JSON.stringify(changes).length).toBeLessThan(2 ** 25);
	});

	test("256 KiB of any text is read in under a second, in the body and in a heading", () => {
		const units = [
			"*a_ ",
			">",
			"[a](",
			"<!-- ",
			"{# ",
			"{#",
			" ",
			"`",
			"~",
			"- ",
			"1",
			"\r",
			"#",
			"}",
			"\t",
			"---",
			"🎉",
			"a:",
			'"',
			"## a\n\nb\n",
		];
		for (const unit of units) {
			const text = unit.repeat(Math.floor((256 * 1024) / Buffer.byteLength(unit)));
			for (const source of [
				text,
				`## ${text}{#a}\n\nb`,
				`## a\n\n${text}\n\n## c\n\nd`,
				`---\n${text}\n---\n${text}`,
				`\`\`\`${text}\n## a\n\nb`,
			]) {
				const start = performance.now();
				readDescription(source);
				expect(performance.now() - start, JSON.stringify(unit)).toBeLessThan(1000);
			}
		}
	});
});

test("C9 the changes read back from the store are the ones that were saved", async () => {
	const { repository, base, head } = commitBoth(
		{ [path]: jobs(), ...other },
		{ [path]: jobs("Intro.\n\n## Retries\n\nOnce.\n") },
	);
	const draft = await draftOf(repository, base, head);
	const { snapshots } = await temporaryStore();
	const { manifest, behaviorChanges } = await draft.finish(answerTo(draft), snapshots);
	expect(behaviorChanges).toHaveLength(3);
	expect(await snapshots.behaviorChanges(manifest.snapshotId)).toEqual(behaviorChanges);
	const again = await draft.finish(answerTo(draft), snapshots);
	expect(again.behaviorChanges).toEqual(behaviorChanges);
});

/** What a change has whichever the head is. */
const fixed = (changes: Array<BehaviorChange>) =>
	changes.map(({ id, entity, sectionId, baseText }) => ({ id, entity, sectionId, baseText }));

test("T18 a description at each level is the same on every revision, and none where there was no text", async () => {
	const at = (word: string) => ({
		[`${RECORDS}/core.md`]: record("system", "core", `Core ${word}.`),
		[path]: jobs(`Jobs ${word}.`),
		[`${RECORDS}/run.md`]: record("file", "src/jobs/run.ts", `Run ${word}.`),
	});
	const added = { [`${RECORDS}/store.md`]: record("subsystem", "store", "New.") };
	const repository = createRepository();
	const base = repository.commit({ ...owned, ...at("before") });
	const changesAt = async (word: string) => {
		const head = repository.commit({ ...owned, ...at(word), ...added }, base);
		const draft = await draftOf(repository, base, head);
		return (await draft.finish(answerTo(draft), { save: async () => {} })).behaviorChanges;
	};
	const [first, second] = [await changesAt("once"), await changesAt("twice")];
	expect(fixed(second)).toEqual(fixed(first));
	expect(new Set(first.map(({ id }) => id)).size).toBe(4);
	expect(first.map(({ entity, baseText }) => [entity.kind, baseText])).toEqual([
		["system", "Core before."],
		["subsystem", "Jobs before."],
		["subsystem", null],
		["file", "Run before."],
	]);
	expect(second.map(({ proposedText }) => proposedText)).toContain("Jobs twice.");
});

const idsOf = (text: string) => readDescription(text).sections.map(({ id }) => id);

describe("a description's sections", () => {
	test.each([
		["Retries {#retry.1}", "retry.1", "Retries"],
		["A `run` *step*", "a-run-step", "A `run` *step*"],
		["Étape 2", "étape-2", "Étape 2"],
		["Kept {#not an id}", "kept-not-an-id", "Kept {#not an id}"],
	])("## %s", (heading, id, words) => {
		expect(readDescription(`## ${heading}\r\n\r\nText.\r\nMore.\r\n\r\n`).sections).toEqual([
			{ id, text: `${words}\n\nText.\nMore.`, line: 1 },
		]);
	});

	test("a heading gives an ID of at most 200 characters", () => {
		expect(idsOf(`## ${"a".repeat(200)}\n\nText.`)).toEqual(["a".repeat(200)]);
		expect(readDescription(`## ${"a".repeat(201)}\n\nText.`)).toMatchObject({
			sections: [],
			withoutId: [1],
		});
	});

	test("only a ## that starts its line begins a section", () => {
		expect(idsOf("## A\n\n- ## b\n> ## c\n ## d\n### e\n##f\n#### g\n")).toEqual(["a"]);
		expect(idsOf("## A\n\n## B\n\n## C\n\nText.")).toEqual(["c"]);
	});

	test.each([
		["a fence", "```md\na\n## No\n```"],
		["a longer fence", "~~~~\na\n~~~\n```\n## No\n~~~~"],
		["an indented fence", "   ```\na\n## No\n   ```"],
		["a comment", "<!-- a\n## No\n-->"],
	])("a ## in %s begins none", (_, block) => {
		expect(idsOf(`## A\n\n${block}\n\n## B\n\nb`)).toEqual(["a", "b"]);
	});

	test.each([
		["code in a sentence", "```a``` and"],
		["a comment on one line", "<!-- a -->"],
		["a fence in a list", "- ```sh\n  a\n  ```"],
		["a fence under a list item", "1. a\n\n   ```sh\n   a"],
	])("a ## after %s begins one", (_, block) => {
		expect(idsOf(`## A\n\n${block}\n\n## B\n\nb`)).toEqual(["a", "b"]);
	});

	test("the opening text has no title, and a byte order mark hides nothing", () => {
		expect(readDescription("\uFEFF\n# Title\n\nText.\n# More\n").sections).toEqual([
			{ id: ":intro", text: "Text.\n# More", line: 4 },
		]);
		expect(readDescription("\uFEFF---\nscope: 'file'\nowner: \"a: b\"\n---").frontMatter).toEqual(
			new Map([
				["scope", "file"],
				["owner", "a: b"],
			]),
		);
	});
});

test("C8 a description past the 16 MiB total never passes for a removed one", async () => {
	const names = Array.from({ length: 80 }, (_, index) => String(100 + index));
	const repository = createRepository();
	const [big, small, code] = ["a ".repeat(2 ** 17 - 8), "Small.\n", "code\n"].map((content) => ({
		id: repository.blob(content),
	}));
	const files = (document = small) => ({
		...owned,
		[MAPPING]: mapping(
			...names.map((name): [string, string, string] => [
				`docs/${name}.md`,
				"file",
				`src/${name}.ts`,
			]),
		),
		...Object.fromEntries(names.map((name) => [`docs/${name}.md`, document ?? ""])),
		...Object.fromEntries(names.map((name) => [`src/${name}.ts`, code ?? ""])),
	});
	const base = repository.commit(files());
	const head = repository.commit(files(big), base);
	const { changes, problems } = await findIn(repository, base, head);
	expect(problems.at(-1)).toContain("16 MiB");
	expect(changes.filter((change) => change.at(-1) === null)).toEqual([]);
});

test("a heading ends the list before it, so an indented fence below it hides its lines", () => {
	const read = JSON.stringify(
		readDescription("## a\n\n- item\n## b\n  ```\n## not a heading\n  ```\n"),
	);
	expect(read).toContain('"b"');
	expect(read).not.toContain('"not-a-heading"');
});

test.each([
	["null", "null"],
	["no list", '{"version":1,"documents":{}}'],
	["an unknown scope", mapping(["docs/a.md", "module", "core"])],
	["an empty owner", mapping(["docs/a.md", "system", ""])],
])("C8 a mapping with %s is told and removes nothing", async (_, text) => {
	const { changes, problems } = await compare({ [path]: jobs() }, { [MAPPING]: text });
	expect(changes).toEqual([]);
	expect(problems).toEqual([expect.stringContaining(MAPPING)]);
	expect(problems[0]).toContain("isn't used");
});

test("C8 a link in the records folder holds back every owner, also where its path was mapped", async () => {
	const notes = `${RECORDS}/notes`;
	const documents = { [MAPPING]: mapping([notes, "subsystem", "jobs"]) };
	const { changes } = await compare(
		{ ...documents, [notes]: "Text.", ...other },
		{ ...documents, [notes]: link("elsewhere") },
	);
	expect(changes).toEqual([]);
});

test("C8 two opening texts of an owner are told apart from two equal headings", async () => {
	const { changes, problems } = await compare(
		{},
		{ [path]: jobs("One."), [`${RECORDS}/more.md`]: jobs("Two.") },
	);
	expect(changes).toEqual([]);
	expect(problems).toEqual([expect.stringContaining("Put one under a `##` heading")]);
});

test("C8 the same sentence is said once, and a long list of lines is cut", async () => {
	const missing: [string, string, string] = ["docs/none.md", "system", "core"];
	const unnamed = jobs("## !\n\nText.\n\n".repeat(7));
	const { problems } = await compare({}, { [MAPPING]: mapping(missing, missing), [path]: unnamed });
	expect(problems).toHaveLength(2);
	expect(problems.join("\n")).toContain("lines 6, 10, 14, 18, 22 and 2 more");
});

test("C4 a system and a subsystem with the same ID have changes of their own", async () => {
	const files = {
		"codespace.json": JSON.stringify({
			version: 1,
			systems: [
				{ id: "core", name: "Core", subsystems: [{ id: "core", name: "Core", paths: [] }] },
			],
		}),
		[`${RECORDS}/system.md`]: record("system", "core", "Whole."),
		[`${RECORDS}/subsystem.md`]: record("subsystem", "core", "Part."),
	};
	const { repository, base, head } = commitBoth({}, files);
	const draft = await draftOf(repository, base, head);
	const { behaviorChanges } = await draft.finish(answerTo(draft), { save: async () => {} });
	expect(behaviorChanges).toHaveLength(2);
	expect(new Set(behaviorChanges.map(({ id }) => id)).size).toBe(2);
});

test("front matter allows spaces, and takes off only a whole pair of quotes", () => {
	const { frontMatter } = readDescription(`--- \nscope : file\nowner: "a\nother: '\n---\t\n`);
	expect(frontMatter).toEqual(
		new Map([
			["scope", "file"],
			["owner", '"a'],
			["other", "'"],
		]),
	);
});

test("a heading that is only an ID leaves the body as the text", () => {
	expect(readDescription("## {#a}\n\nText.").sections).toEqual([
		{ id: "a", text: "Text.", line: 1 },
	]);
});

test("a comment under a list item ends with the list, and a paragraph ends the list too", () => {
	expect(idsOf("## A\n\n- a\n  <!-- open\n\n## B\n\nb")).toEqual(["a", "b"]);
	expect(idsOf("## A\n\n- a\n\nText.\n   ```\na\n## No\n   ```\n\n## B\n\nb")).toEqual(["a", "b"]);
});

const movedSubmodule: Entry = { mode: SUBMODULE, id: "2".repeat(40) };

test.each([
	["submodule whose commit moves", { vendor: submodule }, { vendor: movedSubmodule }, "head"],
	["file that becomes a submodule", { vendor: "Text.\n" }, { vendor: submodule }, "head"],
	["submodule that becomes a file", { vendor: submodule }, { vendor: "Text.\n" }, "base"],
] satisfies Array<[string, Files, Files, "base" | "head"]>)(
	"C8 a %s isn't said to be renamed",
	async (_, before, after, revision) => {
		const described = { [path]: record("file", "vendor", "Text.") };
		const { changes, problems } = await compare(
			revision === "base" ? { ...before, ...described } : before,
			revision === "head" ? { ...after, ...described } : after,
		);
		expect(changes).toEqual([]);
		expect(problems).toEqual([expect.stringContaining("which isn't a file there")]);
	},
);
