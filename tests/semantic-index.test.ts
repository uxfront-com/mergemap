import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type { ReviewAnswer } from "../packages/api/src";
import type { AnalyzerMessage, DependencyEdge } from "../packages/contracts/src";
import {
	createRepository,
	temporaryFolder,
	useHome,
	write,
} from "../packages/git/src/test-support";
import { changedEdges } from "../packages/graph/src";
import { enter, startCommand } from "./command";
import type { RunningCommand } from "./command";
import { readCase } from "./conformance";
import { askAboutHead, buildTime, shipped, snapshotOf } from "./engine";
import type { Files } from "./engine";
import { languagesFolder } from "./fixtures";
import { encodeIndex, indexOf } from "./scip";
import type { CaseIndex } from "./scip";

// What a SCIP index adds to a review on the engine that ships. A number is the criterion's.

const root = join(import.meta.dirname, "..");
const PRODUCER = "scip";

let started: Array<RunningCommand> = [];
beforeEach(() => void useHome());
afterEach(() => {
	for (const { child } of started) {
		child.kill("SIGKILL");
	}
	started = [];
});
vi.setConfig({ testTimeout: buildTime });

const project = {
	"a.ts": 'import { f } from "./b";\nconst mark = "é🚀"; f(mark);\n',
	"b.ts": "export function f(it: string) { return it; }\n",
};
const madeFrom = (files: Files, commit = "head"): CaseIndex => ({
	name: "index.scip",
	commit,
	index: indexOf(files),
});

const edgesIn = (messages: Array<AnalyzerMessage>) =>
	messages.flatMap((it) => (it.type === "facts" ? it.edges : []));
const indexEdges = (messages: Array<AnalyzerMessage>) =>
	edgesIn(messages).filter(({ edge }) => edge.producer.id === PRODUCER);
const diagnosticsIn = (messages: Array<AnalyzerMessage>) =>
	messages.flatMap((it) => (it.type === "diagnostic" ? [it.message] : []));
const analyzersOf = (messages: Array<AnalyzerMessage>) => {
	const last = messages.at(-1);
	return last?.type === "complete" ? last.analyzers.map(({ id }) => id) : [];
};
const semanticsOf = (messages: Array<AnalyzerMessage>, path: string) =>
	messages.flatMap((it) =>
		it.type === "coverage" && it.coverage.scope.kind === "file" && it.coverage.scope.fileId === path
			? [it.coverage.capabilities.semantics]
			: [],
	);

test("C1 a matching index links a call that has no link without it", async () => {
	const without = await askAboutHead(project, shipped);
	const given = await askAboutHead(project, shipped, [madeFrom(project)]);
	const ids = new Set(edgesIn(without).map(({ edge }) => edge.id));
	const added = edgesIn(given).filter(({ edge }) => !ids.has(edge.id));
	expect(diagnosticsIn(given)).toEqual([]);
	expect(added).toHaveLength(1);
	expect(added[0]?.edge).toMatchObject({
		kind: "calls",
		status: "resolved",
		sourceFileId: "a.ts",
		target: { kind: "file", fileId: "b.ts" },
	});
	const covered = added[0]?.spans.map(({ start, end }) =>
		Buffer.from(project["a.ts"]).toString("utf8", start, end),
	);
	expect(covered).toEqual(["f"]);
});

test("C2 each link of an index names a producer that no adapter has", async () => {
	const without = await askAboutHead(project, shipped);
	const given = await askAboutHead(project, shipped, [madeFrom(project)]);
	const adapters = new Set(analyzersOf(without));
	expect(analyzersOf(given)).toEqual([...adapters, PRODUCER]);
	const before = new Set(edgesIn(without).map(({ edge }) => edge.id));
	const producers = edgesIn(given)
		.filter(({ edge }) => !before.has(edge.id))
		.map(({ edge }) => edge.producer.id);
	expect(producers).toEqual([PRODUCER]);
	expect(adapters).not.toContain(PRODUCER);
});

test("C3 an index of another revision gives no link and one message that says so", async () => {
	const { head, indexes } = readCase(root, `${languagesFolder}/typescript/index-stale`);
	const messages = await askAboutHead(head, shipped, indexes);
	expect(indexEdges(messages)).toEqual([]);
	expect(diagnosticsIn(messages)).toEqual([
		"The index moved.json doesn't match this review, so it isn't used. It was made from ccccccc, and the review compares aaaaaaa with bbbbbbb.",
	]);
});

test("C4 an index of another repository gives no link, though it shares paths", async () => {
	const other = {
		"a.ts": 'import { f } from "./b";\nf("a");\n',
		"b.ts": "const first = 1;\nexport function f(it: string) { return it; }\n",
	};
	for (const [commit, message] of [
		["d".repeat(40), "It was made from ddddddd"],
		["head", "The first that differs is b.ts."],
	] as const) {
		const messages = await askAboutHead(project, shipped, [madeFrom(other, commit)]);
		expect(indexEdges(messages)).toEqual([]);
		expect(diagnosticsIn(messages)).toEqual([expect.stringContaining(message)]);
	}
});

const b = "export function f() {}\nexport function h() {}\n";
const calls = 'import { f } from "./b";\nf();\n';
const local = "function f() {}\nf();\n";
const empty = "export {};\n";

const NOT_HERE = "not in the review";
const KEPT = "kept";
const ADDED = "added";
const REMOVED = "removed";
const WAS_UNKNOWN = "evidence-changed, unresolved before";
const IS_UNKNOWN = "head-unknown, resolved before";

/** What the change did to the calls from `a.ts` to `b.ts`, with these indexes. */
async function callsAfter(before: Files, after: Files, sides: Array<"base" | "head">) {
	const indexes = sides.map((side) => madeFrom(side === "base" ? before : after, side));
	const { manifest } = await snapshotOf(before, after, shipped, indexes);
	const said = changedEdges(manifest)
		.filter(({ producer, kind }) => producer.id === PRODUCER && kind === "calls")
		.map(({ change, oldStatus }) =>
			oldStatus === undefined ? change : `${change}, ${oldStatus} before`,
		);
	return said.length === 0 ? NOT_HERE : said.join(" and ");
}

const same = { "b.ts": b, "c.ts": empty };
const both = (a: string) => ({ ...same, "a.ts": a });
test.each<
	[
		change: string,
		before: Files,
		after: Files,
		withBoth: string,
		withHead: string,
		withBase: string,
	]
>([
	["the call stays", both(calls), both(`// New.\n${calls}`), KEPT, WAS_UNKNOWN, IS_UNKNOWN],
	[
		"f is renamed to g",
		both(calls),
		{
			...same,
			"a.ts": calls.replaceAll(/\bf\b/g, "g"),
			"b.ts": b.replace("f()", "g()"),
		},
		KEPT,
		WAS_UNKNOWN,
		IS_UNKNOWN,
	],
	[
		"f gives way to h",
		both(calls),
		both(calls.replaceAll(/\bf\b/g, "h")),
		KEPT,
		WAS_UNKNOWN,
		IS_UNKNOWN,
	],
	[
		"b.ts changes, a.ts doesn't",
		both(calls),
		{ ...both(calls), "b.ts": `${b}// New.\n` },
		KEPT,
		WAS_UNKNOWN,
		IS_UNKNOWN,
	],
	[
		"another file changes",
		both(calls),
		{ ...both(calls), "c.ts": "export const c = 1;\n" },
		NOT_HERE,
		NOT_HERE,
		NOT_HERE,
	],
	["the only call goes", both(calls), both(empty), REMOVED, NOT_HERE, REMOVED],
	["the first call comes", both(empty), both(calls), ADDED, ADDED, NOT_HERE],
	[
		"the call goes, log() stays",
		both(`${calls}log();\n`),
		both("log();\n"),
		REMOVED,
		NOT_HERE,
		IS_UNKNOWN,
	],
	[
		"the call comes, log() was there",
		both("log();\n"),
		both(`${calls}log();\n`),
		ADDED,
		WAS_UNKNOWN,
		NOT_HERE,
	],
	["f becomes a local function", both(calls), both(local), IS_UNKNOWN, NOT_HERE, IS_UNKNOWN],
	["f was a local function", both(local), both(calls), WAS_UNKNOWN, WAS_UNKNOWN, NOT_HERE],
	["a.ts is new", same, both(calls), ADDED, ADDED, NOT_HERE],
	["a.ts is deleted", both(calls), same, REMOVED, NOT_HERE, REMOVED],
])(
	"C6 no index, or one for one side alone, makes a false change: %s",
	async (_, before, after, withBoth, withHead, withBase) => {
		expect({
			both: await callsAfter(before, after, ["base", "head"]),
			head: await callsAfter(before, after, ["head"]),
			base: await callsAfter(before, after, ["base"]),
			none: await callsAfter(before, after, []),
		}).toEqual({ both: withBoth, head: withHead, base: withBase, none: NOT_HERE });
	},
);

test("C6 a side that wasn't read whole confirms nothing", async () => {
	const broken = both("<<<<<<<\n");
	expect(await callsAfter(both(calls), broken, ["base", "head"])).toBe(IS_UNKNOWN);
	expect(await callsAfter(broken, both(calls), ["base", "head"])).toBe(WAS_UNKNOWN);
});

test("C6 a call that goes reads as removed, though its import stays", async () => {
	const [imported = ""] = calls.split("\n");
	expect(await callsAfter(both(calls), both(`${imported}\n`), ["base", "head"])).toBe(REMOVED);
});

test("C6 a function that moves takes its link along", async () => {
	const moved = {
		"a.ts": calls.replace("./b", "./d"),
		"b.ts": empty,
		"c.ts": empty,
		"d.ts": "export function f() {}\n",
	};
	const before = { ...both(calls), "d.ts": empty };
	expect((await callsAfter(before, moved, ["base", "head"])).split(" and ").sort()).toEqual([
		ADDED,
		REMOVED,
	]);
});

/** A project whose index says where an import leads, and what the adapter alone says of it. */
async function withImport(indexed: Files, files = indexed) {
	const given = { name: "index.scip", commit: "head", index: indexOf(indexed) };
	return {
		alone: await askAboutHead(files, shipped),
		messages: await askAboutHead(files, shipped, [given]),
	};
}

test("C11 an import that both link is there once, and one they disagree on twice", async () => {
	const imports = { "a.ts": 'import { f } from "./b";\n', "b.ts": b, "c.ts": b };
	const agreed = await withImport(imports);
	expect(edgesIn(agreed.messages)).toEqual(edgesIn(agreed.alone));
	expect(edgesIn(agreed.alone)).toHaveLength(1);

	// The index is made to say that the same import leads to another file.
	const index = JSON.stringify(indexOf(imports)).replace(
		/("range":\[0,18,23\],"symbol":"[^`]*`)b\.ts/,
		"$1c.ts",
	);
	expect(index).not.toBe(JSON.stringify(indexOf(imports)));
	const messages = await askAboutHead(imports, shipped, [
		{ name: "index.scip", commit: "head", index: JSON.parse(index) },
	]);
	const ends = edgesIn(messages).map(({ edge: { producer, target }, spans }) => [
		producer.id,
		target,
		spans.length,
	]);
	expect(ends).toEqual([
		["typescript", { kind: "file", fileId: "b.ts" }, 1],
		["scip", { kind: "file", fileId: "c.ts" }, 1],
	]);
});

test("C12 a reference that nothing resolves stays unresolved, and is still counted", async () => {
	const files = { "a.ts": 'import { f } from "./gone";\nf();\n' };
	const { alone, messages } = await withImport(files);
	expect(analyzersOf(messages)).toContain(PRODUCER);
	expect(edgesIn(messages)).toEqual(edgesIn(alone));
	expect(edgesIn(messages).map(({ edge }) => edge.status)).toEqual(["unresolved"]);
	expect(semanticsOf(messages, "a.ts")).toEqual([
		{ status: "partial", reason: "1 unresolved reference." },
	]);
});

/** Opens the review of a branch in the built command, with an index and the commit saved beside it. */
async function open(commitOf: (revisions: { base: string; head: string }) => string) {
	const repository = createRepository();
	const before = { ...project, "a.ts": empty };
	const base = repository.commit(before);
	const head = repository.commit(project, base);
	repository.git("update-ref", "refs/heads/main", base);
	repository.git("update-ref", "refs/heads/feature", head);
	repository.git("symbolic-ref", "HEAD", "refs/heads/feature");
	repository.git("reset", "--quiet", "--hard");
	const folder = temporaryFolder();
	write(folder, "index.scip", encodeIndex(indexOf(project)));
	write(folder, "index.scip.commit", `${commitOf({ base, head })}\n`);
	const command = startCommand({
		cwd: repository.folder,
		args: ["--no-open", "--target", "main", "--index", join(folder, "index.scip")],
		env: { ...process.env, MERGEMAP_HOME: temporaryFolder() },
	});
	started.push(command);
	const { call, reviewId } = await enter(await command.link());
	const review: ReviewAnswer = JSON.parse((await call(`/api/v1/reviews/${reviewId}`)).text);
	const { notices }: { notices: Array<string> } = JSON.parse(
		(await call("/api/local/launch")).text,
	);
	await command.ended("SIGINT");
	const fromIndex = review.manifest.edges.filter(
		({ producer }: DependencyEdge) => producer.id === PRODUCER,
	);
	return { base, head, fromIndex, notices, output: command.output() };
}

test("C13 the command shows the links of a matching index", async () => {
	const { fromIndex, notices, output } = await open(({ head }) => head);
	expect(fromIndex).toMatchObject([{ kind: "calls", status: "resolved" }]);
	expect(`${notices.join()}${output}`).not.toContain("index.scip");
});

test("C13 the command says once, in both places, why it doesn't use an index", async () => {
	const other = "c".repeat(40);
	const { base, head, fromIndex, notices, output } = await open(() => other);
	const message = `The index index.scip doesn't match this review, so it isn't used. It was made from ccccccc, and the review compares ${base.slice(0, 7)} with ${head.slice(0, 7)}.`;
	expect(fromIndex).toEqual([]);
	expect(notices[0]).toBe(message);
	expect(notices.filter((it) => it === message)).toHaveLength(1);
	expect(output.split(message)).toHaveLength(2);
});

test("C13 the guide has every message, and the limits it states", () => {
	const guide = readFileSync(join(root, "docs/scip-index.md"), "utf8");
	const source = readFileSync(join(root, "crates/engine/src/index.rs"), "utf8");
	// What the engine writes after the index's name, up to the first value it fills in.
	const messages = [...source.matchAll(/"The index \{(?:shown)?\} ([^{"]+?)(?:\{|")/g)].map(
		([, text = ""]) => text.trim().split(",")[0]?.split(". ")[0] ?? "",
	);
	expect(messages).toHaveLength(6);
	for (const message of messages) {
		expect(guide).toContain(message);
	}
	expect(guide).toContain("128 MiB");
});

const fileSymbol = (path: string) => `made-up npm app 1 \`${path}\`/`;
/** An index in which one reference on the first line of a file leads to another file. */
function indexLinking(commit: string, from: string, range: Array<number>, to: string): CaseIndex {
	const documentOf = (path: string, uses: Array<{ range: Array<number>; symbol: string }>) => ({
		relativePath: path,
		positionEncoding: "UTF16CodeUnitOffsetFromLineStart",
		occurrences: [{ range: [0, 0, 0], symbol: fileSymbol(path), symbolRoles: 1 }, ...uses],
	});
	const index = {
		documents: [documentOf(from, [{ range, symbol: fileSymbol(to) }]), documentOf(to, [])],
	};
	return { name: `${commit}.scip`, commit, index };
}

const importing = (path: string) => ({ "a.ts": `import { f } from "${path}";\n`, "b.ts": b });
/** What the change did to the links from `a.ts` to `b.ts`, by whoever gives each. */
async function importsAfter(before: string, after: string, sides: Array<"base" | "head">) {
	const indexes = sides.map((side) => {
		const end = 18 + `"${side === "base" ? before : after}"`.length;
		return indexLinking(side, "a.ts", [0, 18, end], "b.ts");
	});
	const { manifest } = await snapshotOf(importing(before), importing(after), shipped, indexes);
	return changedEdges(manifest)
		.filter(({ target }) => target.kind === "file")
		.map(({ producer, kind, change }) => `${producer.id} ${kind} ${change}`)
		.sort();
}

// No adapter can resolve `@/b` here, and an index can.
test.each([
	["@/b", "./b", "head-unknown"],
	["./b", "@/b", "evidence-changed"],
	["@/b", "@/b.js", "kept"],
])(
	"C6 an import rewritten from %s to %s is still there by the index",
	async (before, after, withBoth) => {
		const alone = await importsAfter(before, after, []);
		const ofIndex = async (...sides: Array<"base" | "head">) => {
			const said = await importsAfter(before, after, sides);
			const [own, others] = [true, false].map((isOwn) =>
				said.filter((it) => it.startsWith(PRODUCER) === isOwn),
			);
			expect(others).toEqual(alone);
			return own?.join();
		};
		expect(await ofIndex("base", "head")).toBe(`scip imports ${withBoth}`);
		for (const side of ["base", "head"] as const) {
			expect(await ofIndex(side), side).not.toMatch(/added|removed/);
		}
	},
);

test("C11 an import that an adapter guesses at is there once when the index agrees", async () => {
	const files = { "app.py": "import stray\n", "libs/stray/stray.py": "def go(): pass\n" };
	const index = indexLinking("head", "app.py", [0, 7, 12], "libs/stray/stray.py");
	const alone = edgesIn(await askAboutHead(files, shipped));
	expect(alone.map(({ edge }) => [edge.status, edge.target.kind])).toEqual([["candidate", "file"]]);
	const messages = await askAboutHead(files, shipped, [index]);
	expect(analyzersOf(messages)).toContain(PRODUCER);
	expect(edgesIn(messages)).toEqual(alone);
});
