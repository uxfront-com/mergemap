import { createRepository, useHome } from "@mergemap/git/test-support";
import { describe, expect, test } from "vitest";

import { citationsIn } from "./citations";
import { answerTo, draftOf } from "./test-support";

const description = "docs/jobs/retries.md";
const read = (text: string, path = description) => [...citationsIn(text, path)];
/** Each citation in a short form: its path, and its part when it has one. */
const placesIn = (text: string, path = description) =>
	read(text, path).map((citation) => {
		if ("unclear" in citation) {
			return citation.unclear;
		}
		const { path: at, part } = citation.place;
		return part === undefined
			? at
			: `${at} ${part.kind === "name" ? part.name : `${part.startLine}-${part.endLine}`}`;
	});

describe("the place a link names", () => {
	test.each([
		["../../src/run.ts", "src/run.ts"],
		["run.ts", "docs/jobs/run.ts"],
		["./a/../run.ts", "docs/jobs/run.ts"],
		["/src/run.ts", "src/run.ts"],
		["/src/run.ts#start", "src/run.ts start"],
		["/src/run.ts#Runner.stop", "src/run.ts Runner.stop"],
		["/src/run.ts#L10", "src/run.ts 10-10"],
		["/src/run.ts#L10-L14", "src/run.ts 10-14"],
		["/src/run.ts#L14-L10", "src/run.ts 10-14"],
		["/src/run.ts#L0", "src/run.ts 0-0"],
		["/src/run.ts#L10-14", "src/run.ts L10-14"],
		["/src/run.ts?plain=1#L10", "src/run.ts 10-10"],
		["/src/run.ts#", "src/run.ts"],
		["/src/a%20b.ts#caf%C3%A9", "src/a b.ts café"],
		["/src/a%23b.ts", "src/a#b.ts"],
		["</src/a b.ts#x>", "src/a b.ts x"],
		["/src/a(1).ts", "src/a(1).ts"],
		[String.raw`/src/a\(1.ts`, "src/a(1.ts"],
		['/src/run.ts "The loop"', "src/run.ts"],
		["/src/run.ts 'The loop'", "src/run.ts"],
		["/src/run.ts (The loop)", "src/run.ts"],
		["\n/src/run.ts\n", "src/run.ts"],
		["other.md#a-heading", "docs/jobs/other.md"],
		["other.markdown#a-heading", "docs/jobs/other.markdown"],
		["retries.md", description],
		["../../../out.ts", "outside"],
		["/../out.ts", "outside"],
		["/src/50%.ts", "undecodable"],
		["/src/run.ts#%ff", "undecodable"],
	])("%s", (target, expected) => {
		expect(placesIn(`See [it](${target}).`)).toEqual([expected]);
	});

	test("the citation keeps the link as it was written", () => {
		expect(read("[a](/src/a%20b.ts#L2)")).toEqual([
			{
				written: "/src/a%20b.ts#L2",
				place: { path: "src/a b.ts", part: { kind: "lines", startLine: 2, endLine: 2 } },
			},
		]);
	});
});

describe("what isn't a citation", () => {
	test.each([
		["a web address", "[a](https://example.com/run.ts)"],
		["a mail address", "[a](mailto:a@example.com)"],
		["an address with no scheme", "[a](//example.com/run.ts)"],
		["a heading of the same document", "[a](#retries)"],
		["a heading of the same document, by its name", "[a](retries.md#retries)"],
		["a folder", "[a](../../src/)"],
		["the root", "[a](/)"],
		["the root, from the description", "[a](../..)"],
		["a title with no space before it", '[a](</run.ts>"The loop")'],
		["an empty link", "[a]()"],
		["an image", "![a](/run.ts)"],
		["a reference-style link", "[a][b]\n\n[b]: /run.ts"],
		["an inline span of code", "`[a](/run.ts)`"],
		["a longer span of code", "`` ` [a](/run.ts) ``"],
		["a span of code over two lines", "`one\n[a](/run.ts)`"],
		["a fence", "```\n[a](/run.ts)\n```"],
		["a fence of tildes", "~~~ md\n[a](/run.ts)\n~~~"],
		["a fence that has no end", "```\n[a](/run.ts)"],
		["a longer fence", "````\n```\n[a](/run.ts)\n````"],
		["a fence in a list", "- one\n\n  ```\n  [a](/run.ts)\n  ```"],
		["a fence in a quote", "> ```\n> [a](/run.ts)\n> ```"],
		["indented code", "One.\n\n    [a](/run.ts)"],
		["a comment", "<!-- [a](/run.ts) -->"],
		["a comment in a line", "One <!-- [a](/run.ts) --> two."],
		["a comment over several lines", "<!--\n\n[a](/run.ts)\n\n-->"],
		["an escaped bracket", String.raw`\[a](/run.ts)`],
		["a space before the parenthesis", "[a] (/run.ts)"],
		["a target with a space", "[a](/run .ts)"],
		["a parenthesis that never closes", "[a](/run.ts"],
	])("%s", (_, text) => {
		expect(read(text)).toEqual([]);
	});
});

describe("a citation after something that isn't one", () => {
	test.each([
		["a fence", "```\ncode\n```\n[a](/run.ts)"],
		["a fence that its list ends", "- ```\n  code\n\n[a](/run.ts)"],
		["a fence that its quote ends", "> ```\n> code\n\n[a](/run.ts)"],
		["a comment", "<!-- one\ntwo -->\n[a](/run.ts)"],
		["a comment that has no end in its line", "One <!-- two [a](/run.ts)"],
		["a mark of code that has no end", "One ` two [a](/run.ts)"],
		["a mark of code in the item above", "- one `\n- two ` [a](/run.ts)"],
		["an escaped mark of code", "\\`[a](/run.ts)\\`"],
		["a bracket that has no end", "[one [a](/run.ts)"],
		["indented text of a paragraph", "One\n    [a](/run.ts)"],
		["an item of a list", "- one\n\n    [a](/run.ts)"],
		["an image in the link", "[![b](/b.png)](/run.ts)"],
		["code in the link", "[the `run]` loop](/run.ts)"],
		["a link inside a link", "[one [a](/run.ts) two](/other.ts)"],
		["a heading", "### One `\n[a](/run.ts)"],
		["marks of a fence with one of code after them", "``` one ` two\n[a](/run.ts)"],
	])("%s", (_, text) => {
		expect(placesIn(text)).toEqual(["run.ts"]);
	});

	test("several in one paragraph, in their order", () => {
		expect(placesIn("[a](/a.ts), [b](/b.ts#L1)\nand [c](/c.ts#x).")).toEqual([
			"a.ts",
			"b.ts 1-1",
			"c.ts x",
		]);
	});
});

const SIZE = 2 ** 18;
/** Far more than one read takes, and far less than one whose time grows with the square. */
const LINEAR_MS = 2000;
test.each([
	"[",
	"]",
	"[a](",
	"[a](b",
	"[a](<b",
	'[a](b "',
	"[a](b '",
	"[a](b (",
	'[a](b\\ "\\',
	"((((",
	"[a](((((",
	"`",
	"`a``b```c",
	"<!--",
	"<!-- [a](b) ",
	"\\",
	" ",
	"> ",
	"- ",
	"1. ",
	"\n",
	"\t",
	"[a](\n",
	"- `\n",
	"```\n",
	"~~~\n- ",
	"![",
	"[![a](b)](c)",
	"%",
	"../",
])("reads 256 KiB of %j in linear time", (part) => {
	const text = part.repeat(Math.ceil(SIZE / part.length)).slice(0, SIZE);
	const started = performance.now();
	for (const form of [text, `[a](${text}`, `[a](/b.ts#${text})`, `[a](b "${text}`]) {
		read(form);
	}
	expect(performance.now() - started).toBeLessThan(LINEAR_MS);
});

const jobs = (gains: string, loses: string) => ({
	"codespace.json": JSON.stringify({
		version: 1,
		systems: [
			{
				id: "core",
				name: "Core",
				subsystems: [{ id: "jobs", name: "Jobs", paths: ["src/jobs"] }],
			},
		],
	}),
	"run.ts": "one\n",
	".mergemap/behavior/jobs.md": `---\nscope: subsystem\nowner: jobs\n---\n\n## Gains\n\n${gains}\n\n## Loses\n\n${loses}\n\n## Same\n\n[It](/run.ts) runs.\n`,
});

test("C8 a section that only gains or loses a citation is one edited section", async () => {
	useHome();
	const repository = createRepository();
	const base = repository.commit(jobs("It runs.", "[It](/run.ts#L1) runs."));
	const head = repository.commit(jobs("[It](/run.ts#L1) runs.", "It runs."), base);
	const draft = await draftOf(repository, base, head);
	const { behaviorChanges, citationProblems } = await draft.finish(answerTo(draft), {
		save: async () => {},
	});
	expect(
		behaviorChanges.map(({ sectionId, baseText, proposedText, anchors }) => [
			sectionId,
			baseText,
			proposedText,
			anchors.map(({ target }) => target.kind === "lines" && target.side),
		]),
	).toEqual([
		["gains", "Gains\n\nIt runs.", "Gains\n\n[It](/run.ts#L1) runs.", ["new"]],
		["loses", "Loses\n\n[It](/run.ts#L1) runs.", "Loses\n\nIt runs.", ["old"]],
	]);
	expect(citationProblems).toEqual([]);
});
