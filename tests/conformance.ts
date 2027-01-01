import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type {
	AnalyzerMessage,
	ByteSpan,
	Capabilities,
	Capability,
	DependencyEdge,
	SnapshotManifest,
} from "../packages/contracts/src";
import { filesIn } from "./fixtures";
import type { CaseIndex } from "./scip";

// What every language adapter is held to. A case is a small project and what an adapter has to say
// of it, and nothing here knows which language it's in.

const expectedName = "expected.json";
const headFolder = "source/head";
const baseFolder = "source/base";
const indexFolder = "source/index";

/** What an adapter covers, each as `available`, or as `partial: <the reason>`. */
export interface Covered {
	syntax: string;
	semantics: string;
	/** Compared only where a case gives it. */
	framework?: string;
}

/** A declaration or a reference, with its span written as the text it covers. */
export interface Fact {
	kind: string;
	name: string;
	/** The line the text starts on, from 1. */
	line: number;
	text: string;
}

/** A place in a file that an edge goes through. */
export type ExpectedPlace = Pick<Fact, "line" | "text"> & { file: string };

export interface ExpectedEdge {
	kind: string;
	status: string;
	/** The file it leads to. Without one, it leads to a name: `reference`, or else the fact's own. */
	to?: string;
	reference?: string;
	/** The places between its two ends, in their order. Left out for none. */
	via?: Array<ExpectedPlace>;
}

export interface ExpectedReference extends Fact {
	/** Where it leads. Left out for one that leads out of the repository, which is no gap. */
	edges?: Array<ExpectedEdge>;
}

export interface ExpectedFile extends Covered {
	/** Left out for none, like the references. */
	declarations?: Array<Fact>;
	references?: Array<ExpectedReference>;
}

/** An edge of the finished review. */
export interface ExpectedChange {
	/** The source's path on the head, or on the base when the head doesn't have the file. */
	from: string;
	kind: string;
	/** The file it leads to, or else `reference`, the name that leads nowhere. */
	to?: string;
	reference?: string;
	status: string;
	/** Its status on the base, where that differs. */
	was?: string;
	/** The sides whose text it's anchored in. */
	sides: Array<"old" | "new">;
}

/** A case's `expected.json`. */
export interface Expected {
	/** What the case shows, in one sentence. */
	about: string;
	/** Every file of `source/head/`, by its path. */
	files: Record<string, ExpectedFile>;
	/** Every project root of the head, by its path. */
	roots: Record<string, Covered>;
	/** Every edge of the review from `source/base/` to `source/head/`, for a case that has both. */
	change?: Array<ExpectedChange>;
}

/** A case: its folder from the repository's root, and the text of each file on each side. */
export interface Case {
	name: string;
	expected: Expected;
	head: Record<string, string>;
	base?: Record<string, string>;
	/** The indexes the engine gets with the files. */
	indexes?: Array<CaseIndex>;
}

/** One way an answer differs from its case. A project root stands in for the file it's about. */
export interface Problem {
	case: string;
	file: string;
	detail: string;
}

/**
 * The folders in a folder, by their paths from `root`.
 *
 * @throws Error when it has none, so a suite with nothing to check never passes.
 */
export function foldersIn(root: string, folder: string): Array<string> {
	const folders = readdirSync(join(root, folder), { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => `${folder}/${entry.name}`)
		.sort();
	if (folders.length === 0) {
		throw new Error(`${folder} holds no case.`);
	}
	return folders;
}

/** The text of each file under a folder, by its path from there. */
function textsIn(root: string, folder: string): Record<string, string> {
	return Object.fromEntries(
		filesIn(root, folder).map((file) => {
			const bytes = readFileSync(join(root, file));
			const text = bytes.toString("utf8");
			if (!Buffer.from(text).equals(bytes)) {
				throw new Error(`${file} isn't UTF-8 text.`);
			}
			return [file.slice(folder.length + 1), text];
		}),
	);
}

/** A case's indexes, each from a file that a person can read. */
function indexesIn(root: string, name: string): Array<CaseIndex> {
	return Object.entries(textsIn(root, `${name}/${indexFolder}`)).map(([file, text]) => ({
		...(JSON.parse(text) as Omit<CaseIndex, "name">),
		name: file,
	}));
}

/**
 * Reads the case in a folder, by its path from `root`.
 *
 * @throws Error when a part of it is missing.
 */
export function readCase(root: string, name: string): Case {
	const file = `${name}/${expectedName}`;
	const expected = JSON.parse(readFileSync(join(root, file), "utf8")) as Expected;
	for (const field of ["about", "files", "roots"] as const) {
		if (!expected[field]) {
			throw new Error(`${file} has no \`${field}\`.`);
		}
	}
	const hasBase = existsSync(join(root, name, baseFolder));
	if (hasBase !== (expected.change !== undefined)) {
		throw new Error(`${file} needs a \`change\` with a ${baseFolder}/ beside it, or neither.`);
	}
	return {
		name,
		expected,
		head: textsIn(root, `${name}/${headFolder}`),
		...(hasBase && { base: textsIn(root, `${name}/${baseFolder}`) }),
		...(existsSync(join(root, name, indexFolder)) && { indexes: indexesIn(root, name) }),
	};
}

/** What is in only one of two lists, each repeat counted. The order says nothing. */
function differences(what: string, expected: Array<string>, found: Array<string>): Array<string> {
	const extra = [...found];
	const missing = expected.filter((item) => {
		const at = extra.indexOf(item);
		if (at !== -1) {
			extra.splice(at, 1);
		}
		return at === -1;
	});
	return [
		...missing.map((item) => `lacks the ${what} ${item}`),
		...extra.map((item) => `has the ${what} ${item}, which the case doesn't list`),
	];
}

const newline = "\n".charCodeAt(0);

/** The span of an expected fact, or why the case is wrong about it. */
function spanOf(bytes: Buffer, { line, text }: Pick<Fact, "line" | "text">): ByteSpan | string {
	const covered = Buffer.from(text);
	const starts: Array<number> = [];
	let at = 1;
	for (let start = 0; start < bytes.length && at <= line; start += 1) {
		if (at === line && bytes.subarray(start, start + covered.length).equals(covered)) {
			starts.push(start);
		}
		at += Number(bytes[start] === newline);
	}
	const [start] = starts;
	return start !== undefined && starts.length === 1
		? { start, end: start + covered.length }
		: `can't be compared: the case's text ${JSON.stringify(text)} has to start on line ${line} once, and starts there ${starts.length} times`;
}

/** A span in words: the text it covers and where that is, which no other span shares. */
function placeOf(bytes: Buffer, span: ByteSpan | undefined): string {
	if (span === undefined) {
		return "at no place in the text";
	}
	const { start, end } = span;
	const line = bytes.subarray(0, start).filter((byte) => byte === newline).length + 1;
	return `at line ${line}, bytes ${start} to ${end}: ${JSON.stringify(bytes.toString("utf8", start, end))}`;
}

const worded = (capability: Capability): string =>
	capability.status === "available"
		? capability.status
		: `${capability.status}: ${capability.reason}`;
const coveredBy = ({ syntax, semantics, framework }: Capabilities): Required<Covered> => ({
	syntax: worded(syntax),
	semantics: worded(semantics),
	framework: worded(framework),
});
const coverageText = ({ syntax, semantics, framework }: Covered): string =>
	`syntax "${syntax}", semantics "${semantics}"${framework === undefined ? "" : `, framework "${framework}"`}`;

/** What an answer covers, as far as a case says what it expects. */
const comparedTo = (expected: Covered | undefined, { framework, ...found }: Covered): Covered =>
	expected?.framework === undefined ? found : { ...found, framework };

/** What an adapter said of one file, from every message about it. */
function answerAbout(path: string, messages: Array<AnalyzerMessage>) {
	const facts = messages.flatMap((it) => (it.type === "facts" && it.fileId === path ? [it] : []));
	return {
		declarations: facts.flatMap((it) => it.declarations),
		references: facts.flatMap((it) => it.references),
		// A link belongs to the reference at its place, so one edge from two references is two links.
		links: facts
			.flatMap((it) => it.edges)
			.flatMap(({ edge, spans, via = [] }) =>
				(spans.length === 0 ? [undefined] : spans).map((span) => ({ edge, span, via })),
			),
		coverage: messages.flatMap((it) =>
			it.type === "coverage" &&
			it.coverage.scope.kind === "file" &&
			it.coverage.scope.fileId === path
				? [coveredBy(it.coverage.capabilities)]
				: [],
		),
	};
}

/** Where an edge ends: a file's ID, or the name that leads nowhere. */
const endOf = ({ target }: DependencyEdge): string =>
	target.kind === "file" ? target.fileId : `\`${target.reference}\``;

function fileProblems(
	path: string,
	head: Record<string, string>,
	expected: ExpectedFile,
	messages: Array<AnalyzerMessage>,
): Array<string> {
	const wrong: Array<string> = [];
	const bytesOf = (file: string): Buffer => Buffer.from(head[file] ?? "");
	const bytes = bytesOf(path);
	const located = <F extends Fact>(facts: Array<F> = []) =>
		facts.flatMap((fact) => {
			const span = spanOf(bytes, fact);
			if (typeof span === "string") {
				wrong.push(span);
				return [];
			}
			return [{ ...fact, span }];
		});
	const declarations = located(expected.declarations);
	const references = located(expected.references);
	const viaText = (file: string, span: ByteSpan) =>
		` through ${file} ${placeOf(bytesOf(file), span)}`;
	const expectedVia = (places: Array<ExpectedPlace> = []): string =>
		places
			.map(({ file, ...place }) => {
				const span = spanOf(bytesOf(file), place);
				if (typeof span === "string") {
					wrong.push(`${span} in ${file}`);
					return "";
				}
				return viaText(file, span);
			})
			.join();
	const expectedLinks = references.flatMap(({ name, span, edges = [] }) =>
		edges.map(({ kind, status, to, reference = name, via }) => ({
			kind,
			status,
			span,
			end: to ?? `\`${reference}\``,
			via: expectedVia(via),
		})),
	);
	if (wrong.length > 0) {
		return wrong;
	}

	const found = answerAbout(path, messages);
	const factText = ({ kind, name, span }: { kind: string; name: string; span: ByteSpan }) =>
		`${kind} \`${name}\` ${placeOf(bytes, span)}`;
	const linkText = (from: string, kind: string, end: string, status: string, span?: ByteSpan) =>
		`${kind} from ${from} to ${end}, ${status}, ${placeOf(bytes, span)}`;

	// A gap in what a framework ties together is that capability's to say, and any other is the
	// language's own.
	const gapsIn = (capability: "semantics" | "framework") =>
		new Set(
			found.links
				.filter(
					({ edge }) =>
						edge.status === "unresolved" &&
						(edge.kind === "http" ? "framework" : "semantics") === capability,
				)
				.map(({ span }) => placeOf(bytes, span)),
		).size;
	const hiddenGaps = (covered: Required<Covered>): Array<string> =>
		(["semantics", "framework"] as const).flatMap((capability) => {
			const [unresolved, said] = [gapsIn(capability), covered[capability]];
			const isSaid = said !== "available" && said.match(/\d+/g)?.includes(String(unresolved));
			const verb = capability === "semantics" ? "say" : "says";
			return unresolved > 0 && !isSaid
				? [`hides a gap: it has ${unresolved} unresolved, and its ${capability} ${verb} "${said}"`]
				: [];
		});

	return [
		...differences("declaration", declarations.map(factText), found.declarations.map(factText)),
		...differences("reference", references.map(factText), found.references.map(factText)),
		...differences(
			"link",
			expectedLinks.map(
				({ kind, end, status, span, via }) => linkText(path, kind, end, status, span) + via,
			),
			found.links.map(
				({ edge, span, via }) =>
					linkText(edge.sourceFileId, edge.kind, endOf(edge), edge.status, span) +
					via.map((it) => viaText(it.fileId, it.span)).join(),
			),
		),
		...differences(
			"coverage",
			[coverageText(expected)],
			found.coverage.map((it) => coverageText(comparedTo(expected, it))),
		),
		// This holds whatever the case says, so no case can accept a gap that nobody is told of.
		...found.coverage.flatMap(hiddenGaps),
	];
}

/**
 * How the engine's answer about a case's head differs from what the case expects. The engine was
 * asked with each file's path as its ID.
 */
export function problemsOf(
	{ name, expected, head }: Case,
	messages: Array<AnalyzerMessage>,
): Array<Problem> {
	const inFile = (file: string, details: Array<string>) =>
		details.map((detail) => ({ case: name, file, detail }));
	const last = messages.at(-1);
	if (last?.type !== "complete") {
		return inFile(headFolder, [`has no whole answer, which ends in ${JSON.stringify(last)}`]);
	}

	const answered = messages.flatMap((it) => {
		if (it.type === "coverage" && it.coverage.scope.kind === "file") {
			return [it.coverage.scope.fileId];
		}
		return it.type === "facts" ? [it.fileId] : [];
	});
	const paths = new Set([...Object.keys(head), ...Object.keys(expected.files), ...answered]);
	const roots = new Map<string, Array<string>>(Object.keys(expected.roots).map((it) => [it, []]));
	for (const it of messages) {
		if (it.type === "coverage" && it.coverage.scope.kind === "root") {
			const { path } = it.coverage.scope;
			const covered = comparedTo(expected.roots[path], coveredBy(it.coverage.capabilities));
			const text = coverageText(covered);
			roots.set(path, [...(roots.get(path) ?? []), text]);
		}
	}
	return [
		...[...paths].flatMap((path) => {
			const text = head[path];
			const file = expected.files[path];
			if (text === undefined) {
				return inFile(path, [`isn't in ${headFolder}/`]);
			}
			return inFile(
				path,
				file === undefined
					? [`isn't in the \`files\` of ${expectedName}`]
					: fileProblems(path, head, file, messages),
			);
		}),
		...[...roots].flatMap(([path, found]) => {
			const root = expected.roots[path];
			const listed = root === undefined ? [] : [coverageText(root)];
			return inFile(path, differences("root's coverage", listed, found));
		}),
	];
}

const changeText = ({ kind, to, reference, status, was, sides }: ExpectedChange): string =>
	`${kind} to ${to ?? `\`${reference}\``}, ${was === undefined ? "" : `${was} before and `}${status}, on ${[...sides].sort().join(" and ")}`;

/** How the edges of a finished review differ from the case's `change`. */
export function changeProblems(
	{ name, expected }: Case,
	{ files, unchangedFiles, edges }: SnapshotManifest,
): Array<Problem> {
	const paths = new Map([
		...files.map((it) => [it.fileId, it.newPath ?? it.oldPath ?? it.fileId] as const),
		...unchangedFiles.map((it) => [it.fileId, it.path] as const),
	]);
	const pathOf = (fileId: string) => paths.get(fileId) ?? fileId;
	const listed = expected.change ?? [];
	const found = edges.map(({ kind, sourceFileId, target, status, oldStatus, anchors }) => ({
		from: pathOf(sourceFileId),
		kind,
		...(target.kind === "file" ? { to: pathOf(target.fileId) } : { reference: target.reference }),
		status,
		...(oldStatus !== undefined && { was: oldStatus }),
		sides: [
			...new Set(anchors.flatMap(({ target: it }) => (it.kind === "lines" ? [it.side] : []))),
		],
	}));
	return [...new Set([...listed, ...found].map(({ from }) => from))].flatMap((from) => {
		const ofFile = (all: Array<ExpectedChange>) =>
			all.flatMap((it) => (it.from === from ? [changeText(it)] : []));
		return differences("edge of the review", ofFile(listed), ofFile(found)).map((detail) => ({
			case: name,
			file: from,
			detail,
		}));
	});
}
