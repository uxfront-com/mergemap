import type { AnalyzerMessage, Anchor, Capabilities } from "@mergemap/contracts";
import { openRepository } from "@mergemap/git";
import { createRepository, useHome } from "@mergemap/git/test-support";
import type { Entry } from "@mergemap/git/test-support";
import { contextDigest, splitLines } from "@mergemap/review";
import { beforeEach, describe, expect, onTestFinished, test, vi } from "vitest";

import type { DescribedSection } from "./descriptions";
import type { SnapshotDraft } from "./draft";
import { findingSummaryOf } from "./evidence";
import { answerTo, coverageOf, draftOf, fileAt, temporaryStore } from "./test-support";

beforeEach(() => void useHome());

type Files = Record<string, string | Entry>;
const RECORDS = ".mergemap/behavior";
const path = `${RECORDS}/jobs.md`;
const jobs = (text: string, id = "Runs"): string =>
	`---\nscope: subsystem\nowner: jobs\n---\n\n## ${id}\n\n${text}\n`;
const owned = {
	"codespace.json": JSON.stringify({
		version: 1,
		systems: [
			{ id: "core", name: "Core", subsystems: [{ id: "jobs", name: "Jobs", paths: ["src/jobs"] }] },
		],
	}),
};
const code = "one\ntwo\nthree\nfour\nfive\n";

/** The declarations of a file, each `[name, first byte, last byte]`, and how much was read of it. */
type Declares = {
	at: string;
	side: "old" | "new";
	names?: Array<[name: string, start: number, end: number]>;
	syntax?: Capabilities["syntax"];
};

function factsOf(draft: SnapshotDraft, declared: Array<Declares>): Array<AnalyzerMessage> {
	return declared.flatMap(({ at, side, names = [], syntax = { status: "available" } }) => {
		const file = fileAt(draft, side, at);
		return [
			{
				type: "facts" as const,
				requestId: "req_1",
				fileId: file.fileId,
				side,
				producer: { id: "toy", version: "1.0.0" },
				declarations: names.map(([name, start, end]) => ({
					name,
					kind: "function" as const,
					span: { start, end },
				})),
				references: [],
				edges: [],
			},
			coverageOf(file, { syntax }),
		];
	});
}

/** Compares two trees, each with a `codespace.json`, and says what became of their citations. */
async function compare(before: Files, after: Files, ...declared: Array<Declares>) {
	const repository = createRepository();
	const base = repository.commit({ ...owned, "change.txt": "1", ...before });
	const head = repository.commit({ ...owned, "change.txt": "2", ...after }, base);
	const draft = await draftOf(repository, base, head);
	const { snapshots } = await temporaryStore();
	const answer = answerTo(draft, ...factsOf(draft, declared));
	const found = await draft.finish(answer, snapshots);
	const { manifest, behaviorChanges, evidence, citationProblems } = found;
	const pathOf = new Map([
		...manifest.unchangedFiles.map((file) => [file.fileId, file.path] as const),
		...manifest.files.map((file) => [file.fileId, file.newPath ?? file.oldPath] as const),
	]);
	const placesOf = (anchors: Array<Anchor>) =>
		anchors.map(({ fileId, target }) =>
			target.kind === "file"
				? pathOf.get(fileId)
				: `${pathOf.get(fileId)} ${target.side} ${target.startLine}-${target.endLine}`,
		);
	return {
		...found,
		repository,
		snapshots,
		head,
		problems: citationProblems,
		changed: behaviorChanges.map(({ anchors }) => placesOf(anchors)),
		findings: evidence.map(({ summary, anchors }) => [summary, ...placesOf(anchors)]),
	};
}

describe("the places of a behavior change", () => {
	test("each wording opens its own revision, and the base's places come first", async () => {
		const { changed, problems } = await compare(
			{ "a.ts": code, [path]: jobs("[It](/a.ts#go) and [more](/a.ts#L5).") },
			{ "a.ts": `zero\n${code}`, [path]: jobs("Now [it](/a.ts#go) and [more](/a.ts#L6).") },
			{ at: "a.ts", side: "old", names: [["go", 0, 7]] },
			{ at: "a.ts", side: "new", names: [["go", 5, 12]] },
		);
		expect(changed).toEqual([["a.ts old 1-2", "a.ts old 5-5", "a.ts new 2-3", "a.ts new 6-6"]]);
		expect(problems).toEqual([]);
	});

	test("a citation never falls back to the other revision", async () => {
		const { changed, problems, findings } = await compare(
			{ "a.ts": "one\n", [path]: jobs("[It](/a.ts#L2) and [new](/b.ts).") },
			{ "a.ts": "one\ntwo\n", "b.ts": "x\n", [path]: jobs("Now [it](/a.ts#L2).") },
		);
		expect(changed).toEqual([["a.ts new 2-2"]]);
		expect(problems).toEqual([
			`The citation \`/a.ts#L2\` in the description \`${path}\` of the base revision has no link: \`a.ts\` ends at line 1.`,
			`The citation \`/b.ts\` in the description \`${path}\` of the base revision has no link: there is no file \`b.ts\`.`,
		]);
		expect(findings).toEqual([]);
	});

	test("a renamed file opens at its lines on both sides", async () => {
		const { changed, manifest } = await compare(
			{ "a.ts": code, [path]: jobs("[It](/a.ts#L2) and [all](/a.ts).") },
			{ "b.ts": `${code}six\n`, [path]: jobs("[It](/b.ts#L3) and [all](/b.ts).") },
		);
		expect(manifest.files).toContainEqual(
			expect.objectContaining({ oldPath: "a.ts", newPath: "b.ts" }),
		);
		expect(changed).toEqual([["b.ts old 2-2", "b.ts new 3-3", "b.ts"]]);
	});

	test("an unchanged file has one anchor for both wordings, and the manifest names it", async () => {
		const { changed, manifest } = await compare(
			{ "a.ts": code, [path]: jobs("[It](/a.ts#L2).") },
			{ "a.ts": code, [path]: jobs("Now [it](/a.ts#L2) and [it](/a.ts#L2-L2).") },
		);
		expect(changed).toEqual([["a.ts new 2-2"]]);
		expect(manifest.unchangedFiles.map((file) => file.path)).toContain("a.ts");
	});

	test("a whole file is one anchor, of the head when the head cites it", async () => {
		const files = { "a.ts": code, "gone.ts": "x\n" };
		const { behaviorChanges, changed, repository, head } = await compare(
			{ ...files, [path]: jobs("[It](/a.ts) and [that](/gone.ts).") },
			{ "a.ts": `${code}six\n`, [path]: jobs("Now [it](/a.ts).") },
		);
		expect(changed).toEqual([["gone.ts", "a.ts"]]);
		expect(behaviorChanges[0]?.anchors[1]?.blob).toBe(
			repository.git("rev-parse", `${head}:a.ts`).trim(),
		);
	});

	test("a binary file can be cited whole, and not by its lines", async () => {
		const { changed, problems } = await compare(
			{},
			{
				"a.bin": { content: Buffer.from([1, 0, 2]) },
				[path]: jobs("[It](/a.bin) and [it](/a.bin#L1)."),
			},
		);
		expect(changed).toEqual([["a.bin"]]);
		expect(problems.join()).toContain("`a.bin` is binary, too large or not in this clone.");
	});

	test("every anchor's digest is the one of its own text, in any encoding of its lines", async () => {
		const text = "é\r\n🙂 two\r\nthree";
		const { behaviorChanges, repository } = await compare(
			{},
			{ "a.ts": text, [path]: jobs("[It](/a.ts#go), [two](/a.ts#L1-L2) and [three](/a.ts#L3).") },
			{ at: "a.ts", side: "new", names: [["go", 4, 12]] },
		);
		const anchors = behaviorChanges.flatMap((change) => change.anchors);
		expect(anchors).toHaveLength(3);
		const opened = await openRepository(repository.folder);
		for (const { blob, target } of anchors) {
			expect(target.kind).toBe("lines");
			if (target.kind === "lines") {
				const saved = (await opened.text(blob)) ?? "";
				expect(saved).toBe(text);
				expect(await contextDigest(splitLines(saved), target.startLine, target.endLine)).toBe(
					target.contextDigest,
				);
			}
		}
	});

	test("two ranges that start at one line are two places", async () => {
		const { changed } = await compare(
			{},
			{ "a.ts": code, [path]: jobs("[It](/a.ts#L1-L2) and [more](/a.ts#L1-L3).") },
		);
		expect(changed).toEqual([["a.ts new 1-2", "a.ts new 1-3"]]);
	});

	test("the lines of more files than one read takes are all found", async () => {
		const files = Array.from({ length: 201 }, (_, index) => `f${index}.ts`);
		const { changed, problems } = await compare(
			{},
			{
				...Object.fromEntries(files.map((name) => [name, `${name}\n`])),
				[path]: jobs(files.map((name) => `[x](/${name}#L1)`).join(" ")),
			},
		);
		expect(problems).toEqual([]);
		expect(changed).toEqual([files.map((name) => `${name} new 1-1`)]);
	});

	test("a link to a folder is no citation, and needs no message", async () => {
		const { changed, problems } = await compare(
			{},
			{ "src/a/b.ts": code, [path]: jobs("[It](/src) and [that](/src/a).") },
		);
		expect([changed, problems]).toEqual([[[]], []]);
	});
});

describe("a name", () => {
	const names: Declares["names"] = [
		["twice", 0, 3],
		["twice", 4, 7],
		["Runner", 8, 23],
		["stop", 8, 12],
		["start", 14, 18],
		["Queue", 24, 40],
		["stop", 24, 27],
		["deep", 28, 40],
		["deep", 30, 34],
		["only", 32, 33],
		["a.b", 41, 42],
		["stop.now", 43, 44],
		["Shape", 45, 46],
		["Shape", 46, 48],
		["area", 46, 47],
	];
	const text = `${"abc\n".repeat(12)}`;
	test.each([
		["overloads give an anchor each", "twice", ["1-1", "2-2"]],
		["a class", "Runner", ["3-6"]],
		["a name in one place inside others", "start", ["4-5"]],
		["a name in a class", "Runner.stop", ["3-3"]],
		["a name in another class", "Queue.stop", ["7-7"]],
		["the outer of two of one name", "deep", ["8-10"]],
		["the inner of two of one name", "deep.deep", ["8-9"]],
		["a name further in", "Queue.only", ["9-9"]],
		["a module whose name has a dot", "a.b", ["11-11"]],
		["a name in one of two owners of one name", "Shape.area", ["12-12"]],
	])("%s", async (_, name, lines) => {
		const { changed, problems } = await compare(
			{},
			{ "a.ts": text, [path]: jobs(`[It](/a.ts#${name}).`) },
			{ at: "a.ts", side: "new", names },
		);
		expect(problems).toEqual([]);
		expect(changed).toEqual([lines.map((range) => `a.ts new ${range}`)]);
	});

	test("one right in the file wins over the ones inside others", async () => {
		const { changed } = await compare(
			{},
			{ "a.ts": text, [path]: jobs("[It](/a.ts#stop).") },
			{ at: "a.ts", side: "new", names: [...names, ["stop", 44, 47]] },
		);
		expect(changed).toEqual([["a.ts new 12-12"]]);
	});
});

const available = { status: "available" } as const;
const partial = { status: "partial", reason: "A line doesn't parse." } as const;
const unavailable = { status: "unavailable", reason: "No adapter." } as const;
const at = (side: Declares["side"], syntax: Capabilities["syntax"], ...names: Array<string>) => ({
	at: "a.ts",
	side,
	syntax,
	names: names.map((name): [string, number, number] => [name, 0, 3]),
});

describe("a citation that both revisions have, and that has no place in the head", () => {
	const link = { mode: "120000", content: "elsewhere" };
	const submodule = { mode: "160000", id: "1".repeat(40) };
	test.each<
		[
			label: string,
			target: string,
			after: Files,
			reason: string,
			finding: string | undefined,
			...declared: Array<Declares>,
		]
	>([
		[
			"a file that is gone",
			"/a.ts",
			{},
			"there is no file `a.ts`",
			"a file that the head revision doesn't have",
		],
		[
			"lines of a file that is gone",
			"/a.ts#L1",
			{},
			"there is no file `a.ts`",
			"a file that the head revision doesn't have",
		],
		[
			"a line past the end",
			"/a.ts#L5",
			{ "a.ts": "one\n" },
			"`a.ts` ends at line 1",
			"line 5 of a file that is shorter in the head revision",
		],
		[
			"lines past the end",
			"/a.ts#L1-L5",
			{ "a.ts": "one\n" },
			"`a.ts` ends at line 1",
			"lines 1 to 5 of a file that is shorter in the head revision",
		],
		[
			"a line of a file that is empty",
			"/a.ts#L1",
			{ "a.ts": "" },
			"`a.ts` is empty",
			"line 1 of a file that is shorter in the head revision",
		],
		[
			"a name that is gone",
			"/a.ts#go",
			{ "a.ts": "x\n" },
			"`a.ts` declares no `go`",
			"`go`, which the head revision doesn't have",
			at("old", available, "go"),
			at("new", available),
		],
		[
			"a name of a file that was read in part",
			"/a.ts#go",
			{ "a.ts": "x\n" },
			"Mergemap found no `go` in `a.ts`, and couldn't read all of it",
			undefined,
			at("old", available, "go"),
			at("new", partial),
		],
		[
			"a name of a file with no adapter",
			"/a.ts#go",
			{ "a.ts": "x\n" },
			"Mergemap reads no names in `a.ts`, so link to its lines",
			undefined,
			at("old", available, "go"),
			at("new", unavailable),
		],
		[
			"a name that is now in several places",
			"/a.ts#go",
			{ "a.ts": code },
			"`a.ts` declares `go` in several places, so write its owner too, like `Owner.name`",
			undefined,
			at("old", available, "go"),
			{
				at: "a.ts",
				side: "new",
				names: [
					["A", 0, 7],
					["go", 0, 3],
					["B", 8, 18],
					["go", 8, 13],
				],
			},
		],
		[
			"a name that is now in several places of its owner",
			"/a.ts#Runner.go",
			{ "a.ts": code },
			"`a.ts` declares `Runner.go` in several places, so write its owner too, like `Owner.name`",
			undefined,
			{
				at: "a.ts",
				side: "old",
				names: [
					["Runner", 0, 7],
					["go", 0, 3],
				],
			},
			{
				at: "a.ts",
				side: "new",
				names: [
					["Runner", 0, 18],
					["A", 0, 7],
					["go", 0, 3],
					["B", 8, 18],
					["go", 8, 13],
				],
			},
		],
		[
			"a name with too many declarations in owners of one name",
			"/a.ts#Runner.go",
			{ "a.ts": "x".repeat(99) },
			"`a.ts` declares `Runner.go` more than 20 times",
			undefined,
			{
				at: "a.ts",
				side: "old",
				names: [
					["Runner", 0, 7],
					["go", 0, 3],
				],
			},
			{
				at: "a.ts",
				side: "new",
				names: [0, 40].flatMap((start) => [
					["Runner", start, start + 40] as [string, number, number],
					...Array.from(
						{ length: 11 },
						(_, n) => ["go", start + n * 2, start + n * 2 + 1] as [string, number, number],
					),
				]),
			},
		],
		[
			"a name with too many declarations",
			"/a.ts#go",
			{ "a.ts": "x".repeat(99) },
			"`a.ts` declares `go` more than 20 times",
			undefined,
			at("old", available, "go"),
			{
				at: "a.ts",
				side: "new",
				names: Array.from({ length: 21 }, (_, n) => ["go", n * 2, n * 2 + 1]),
			},
		],
		[
			"a line of a file that is now binary",
			"/a.ts#L1",
			{ "a.ts": { content: Buffer.from([1, 0, 2]) } },
			"`a.ts` is binary, too large or not in this clone",
			undefined,
		],
		[
			"a file that is now a submodule",
			"/a.ts",
			{ "a.ts": submodule },
			"`a.ts` is a submodule, which is another repository",
			undefined,
		],
		[
			"a file under a link",
			"/src/a.ts",
			{ src: link },
			"`src` above it is a link or a submodule",
			undefined,
		],
		[
			"a file under a submodule",
			"/src/a.ts",
			{ src: submodule },
			"`src` above it is a link or a submodule",
			undefined,
		],
	])("%s", async (_, target, after, reason, finding, ...declared) => {
		const description = { [path]: jobs(`[It](${target}).`) };
		// What the head has beside the description. A target in `src` breaks since the file goes.
		const kept: Record<string, string> = target.startsWith("/src") ? {} : { "src/a.ts": code };
		const { problems, findings, changed, manifest, evidence } = await compare(
			{ "a.ts": code, "src/a.ts": code, ...description },
			{ ...kept, ...after, ...description },
			...declared,
		);
		expect(changed).toEqual([]);
		expect(problems).toEqual([
			`The citation \`${target}\` in the description \`${path}\` of the head revision has no link: ${reason}.`,
		]);
		expect(findings.map(([summary]) => summary)).toEqual(
			finding === undefined
				? []
				: [`The section \`runs\` of the subsystem \`jobs\` cites ${finding}.`],
		);
		expect(manifest.evidenceIds).toEqual(evidence.map(({ id }) => id));
	});
});

describe("a citation that is unclear", () => {
	test.each([
		["/../a.ts", "it leads out of the repository"],
		["/a%.ts", "it has a `%` that stands for no character"],
		["/a.ts#L0", "the first line of a file is 1"],
	])("%s", async (target, reason) => {
		const files = { "a.ts": code, [path]: jobs(`[It](${target}).`) };
		const { problems, findings } = await compare(files, { ...files, "a.ts": "one\n" });
		expect(problems).toEqual([
			`The citation \`${target}\` in the description \`${path}\` of both revisions has no link: ${reason}.`,
		]);
		expect(findings).toEqual([]);
	});
});

test("a problem that both wordings of a changed section have is told once", async () => {
	const { problems } = await compare(
		{ "a.ts": code, [path]: jobs("[It](/b.ts) before.") },
		{ "a.ts": code, [path]: jobs("[It](/b.ts) after.") },
	);
	expect(problems).toEqual([
		`The citation \`/b.ts\` in the description \`${path}\` of both revisions has no link: there is no file \`b.ts\`.`,
	]);
});

test("a problem that two sections of a description have is told once", async () => {
	const { problems } = await compare(
		{},
		{ [path]: `${jobs("[It](/b.ts).")}\n## More\n\n[It](/b.ts) again.\n` },
	);
	expect(problems).toHaveLength(1);
});

describe("a finding", () => {
	const cites = { [path]: jobs("[It](/a.ts#L5).") };
	test("is a record of the head, with the old lines and the commit's own time", async () => {
		const { evidence, findings, manifest, snapshots, repository, head } = await compare(
			{ "a.ts": code, ...cites },
			{ "a.ts": "one\n", ...cites },
		);
		const seconds = Number(repository.git("show", "-s", "--format=%ct", head));
		expect(evidence).toEqual([
			{
				id: expect.stringMatching(/^ev_/),
				kind: "rule",
				revision: head,
				source: "personal-runner",
				recordedAt: new Date(seconds * 1000).toISOString(),
				summary: expect.any(String),
				anchors: [expect.objectContaining({ comparisonId: manifest.comparison.id })],
			},
		]);
		expect(findings[0]?.slice(1)).toEqual(["a.ts old 5-5"]);
		expect(await snapshots.evidence(manifest.snapshotId)).toEqual(evidence);
	});

	test("has the head commit's time, and not the base's", async () => {
		onTestFinished(() => void vi.unstubAllEnvs());
		const repository = createRepository();
		vi.stubEnv("GIT_COMMITTER_DATE", "2020-01-01T00:00:00Z");
		const base = repository.commit({ ...owned, "a.ts": code, ...cites });
		vi.stubEnv("GIT_COMMITTER_DATE", "2021-02-03T04:05:06Z");
		const head = repository.commit({ ...owned, "a.ts": "one\n", ...cites }, base);
		const draft = await draftOf(repository, base, head);
		const { snapshots } = await temporaryStore();
		const { evidence } = await draft.finish(answerTo(draft), snapshots);
		expect(evidence.map(({ recordedAt }) => recordedAt)).toEqual(["2021-02-03T04:05:06.000Z"]);
	});

	test("opens every place that its name had", async () => {
		const text = { [path]: jobs("[It](/a.ts#go).") };
		const { findings } = await compare(
			{ "a.ts": code, ...text },
			{ "a.ts": "x\n", ...text },
			{
				at: "a.ts",
				side: "old",
				names: [
					["go", 0, 3],
					["go", 8, 13],
				],
			},
			at("new", available),
		);
		expect(findings.map(([, ...places]) => places)).toEqual([["a.ts old 1-1", "a.ts old 3-3"]]);
	});

	test("has the same ID wherever its lines are, and however its link is written", async () => {
		const ids = await Promise.all(
			[
				["/a.ts#go", 0],
				["../../a.ts#go", 8],
			].map(async ([target, start]) => {
				const text = { [path]: jobs(`[It](${target}).`) };
				const { evidence } = await compare(
					{ "a.ts": code, ...text },
					{ "a.ts": "x\n", ...text },
					{ at: "a.ts", side: "old", names: [["go", Number(start), Number(start) + 3]] },
					at("new", available),
				);
				return evidence.map(({ id }) => id);
			}),
		);
		expect(ids[0]).toHaveLength(1);
		expect(ids[1]).toEqual(ids[0]);
	});

	test("isn't made of a citation that the base has no place for either", async () => {
		const { findings, problems } = await compare(
			{ "a.ts": "one\n", ...cites },
			{ "a.ts": "two\n", ...cites },
		);
		expect(findings).toEqual([]);
		expect(problems).toHaveLength(1);
		expect(problems[0]).toContain("of both revisions");
	});

	test("isn't made of a citation that only the head has", async () => {
		const { findings, problems } = await compare(
			{ "a.ts": code, [path]: jobs("It.") },
			{ "a.ts": "one\n", ...cites },
		);
		expect(findings).toEqual([]);
		expect(problems).toHaveLength(1);
	});

	test("isn't made when the description moved and its link leads elsewhere", async () => {
		const text = jobs("[It](../../a.ts).");
		const { findings, problems } = await compare(
			{ "a.ts": code, [path]: text },
			{ "a.ts": code, [`${RECORDS}/deep/jobs.md`]: text },
		);
		expect(findings).toEqual([]);
		expect(problems.join()).toContain("there is no file `.mergemap/a.ts`");
	});

	test("is made of a section whose text changed too", async () => {
		const { findings, changed } = await compare(
			{ "a.ts": code, ...cites },
			{ "a.ts": "one\n", [path]: jobs("Now [it](/a.ts#L5).") },
		);
		expect(findings).toHaveLength(1);
		expect(changed).toEqual([["a.ts old 5-5"]]);
	});

	test("says nothing of a problem that the change solved in a text it kept", async () => {
		const { problems } = await compare({ "a.ts": "one\n", ...cites }, { "a.ts": code, ...cites });
		expect(problems).toEqual([]);
	});
});

const links = (count: number) =>
	Array.from({ length: count }, (_, n) => `[it](/a.ts#L${n + 1})`).join(" ");

test("what was read of a file in one revision says nothing of the other", async () => {
	const { problems } = await compare(
		{ "a.ts": code, [path]: jobs("[It](/a.ts#go) before.") },
		{ "a.ts": "x\n", [path]: jobs("After.") },
		at("old", partial),
		at("new", available),
	);
	expect(problems).toEqual([
		`The citation \`/a.ts#go\` in the description \`${path}\` of the base revision has no link: Mergemap found no \`go\` in \`a.ts\`, and couldn't read all of it.`,
	]);
});

test("2,000 citations are read in a revision, and each description past that is named", async () => {
	const { changed, problems } = await compare(
		{},
		{
			"a.ts": "x\n".repeat(3000),
			[path]: jobs(links(1999)),
			[`${RECORDS}/more.md`]: jobs(links(3), "More"),
			[`${RECORDS}/rest.md`]: jobs(links(1), "Rest"),
		},
	);
	expect(changed.map((places) => places.length)).toEqual([1999, 1, 0]);
	expect(problems).toEqual(
		["more", "rest"].map(
			(name) =>
				`The description \`${RECORDS}/${name}.md\` of the head revision has citations that weren't read, since Mergemap reads 2,000 in a revision.`,
		),
	);
});

test("a description of the base whose citations weren't all read is named too", async () => {
	const { problems } = await compare(
		{ "a.ts": "x\n".repeat(3000), [path]: jobs(links(2001)) },
		{ "a.ts": "x\n", [path]: jobs("None.") },
	);
	expect(problems).toEqual([
		`The description \`${path}\` of the base revision has citations that weren't read, since Mergemap reads 2,000 in a revision.`,
	]);
});

test("many citations of a name with many declarations stay quick to look up", async () => {
	const file = "x".repeat(1_000_500);
	const text = Array.from({ length: 1999 }, (_, index) => `[x](/a.ts#a.b.c${index})`).join("\n\n");
	const names: Declares["names"] = [
		...Array.from({ length: 20 }, (_, n) => ["a", n * 10, n * 10 + 5] as [string, number, number]),
		...Array.from(
			{ length: 100_000 },
			(_, n) => ["b", 500 + n * 10, 505 + n * 10] as [string, number, number],
		),
	];
	const start = performance.now();
	const { problems } = await compare(
		{ "a.ts": file },
		{ "a.ts": file, [path]: jobs(text) },
		{ at: "a.ts", side: "new", names },
	);
	expect(performance.now() - start).toBeLessThan(3000);
	expect(problems).toHaveLength(1999);
}, 60_000);

const section = (fields: Partial<DescribedSection>) => ({
	id: "retries",
	scope: "subsystem" as const,
	owner: "jobs",
	...fields,
});
const name = (text: string) => ({ part: { kind: "name" as const, name: text } });

describe("a summary", () => {
	test.each([
		[
			{ id: ":intro" },
			name("drop"),
			"The opening text of the subsystem `jobs` cites `drop`, which the head revision doesn't have.",
		],
		[
			{ scope: "system" as const, owner: "core" },
			name("A.b"),
			"The section `retries` of the system `core` cites `A.b`, which the head revision doesn't have.",
		],
		[
			{ scope: "file" as const, owner: "src/a b.ts" },
			name("a b"),
			"The section `retries` of a file cites a name that the head revision doesn't have.",
		],
		[
			{ id: "größe", owner: "`x`" },
			name("`"),
			"A section of a subsystem cites a name that the head revision doesn't have.",
		],
	])("%j", (fields, place, expected) => {
		expect(findingSummaryOf(section(fields), place, "name")).toBe(expected);
	});
});
