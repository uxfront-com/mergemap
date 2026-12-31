import type {
	Anchor,
	BehaviorChange,
	ByteSpan,
	Capabilities,
	Declaration,
	Evidence,
} from "@mergemap/contracts";
import { LINK_MODE, SUBMODULE_MODE } from "@mergemap/git";
import type { GitRepository, TreeFile } from "@mergemap/git";

import { anchorsOf, lineTable } from "./anchors";
import type { LineTable } from "./anchors";
import type { DescribedStatement } from "./behavior";
import { citationsIn } from "./citations";
import type { Place } from "./citations";
import { INTRO_ID } from "./description";
import { quoted } from "./descriptions";
import type { DescribedSection } from "./descriptions";
import type { SideFile } from "./edges";
import { SnapshotError } from "./error";
import { evidenceIdOf } from "./ids";
import type { Answer, Side } from "./messages";

/** How many citations are read in each revision, so a report stays small enough to send. */
const CITATION_LIMIT = 2000;
/** The most declarations that one name can stand for, like the overloads of a function. */
const MAX_DECLARATIONS = 20;
/** How many texts are in memory at once. */
const TEXTS_AT_ONCE = 200;

/** One revision, as its citations are looked up in it. */
export interface CitedRevision {
	/** Every entry of its tree. */
	tree: Array<TreeFile>;
	/** Its files, as the comparison knows them. */
	files: Array<SideFile>;
}

/** What the citations of a comparison add up to. */
export interface CitedBehavior {
	/** The behavior changes, each with the places it cites. */
	changes: Array<BehaviorChange>;
	/** Each citation that the head broke. */
	evidence: Array<Evidence>;
	/** Each citation that gives no link, in one sentence with its description and the reason. */
	problems: Array<string>;
}

/** What a revision lacks of a place, when it's certain. */
type Missing = "file" | "lines" | "name";

/** What became of a place: its anchors, or why it has none. */
type Found = { anchors: Array<Anchor> } | { reason: string; missing?: Missing };

/** A citation of a section, and what became of it. */
interface Cited {
	/** As the description has it. */
	written: string;
	/** The same for every way to write one place. Nothing for a link that leads to none. */
	key?: string;
	place?: Place;
	found: Found;
}

/** What one revision's sections cite. */
interface CitedSections {
	of: Map<DescribedSection, Array<Cited>>;
	/** The descriptions with citations that weren't read. */
	unread: Set<string>;
}

const placeKey = ({ path, part }: Place): string =>
	JSON.stringify([
		path,
		part?.kind === "lines" ? [part.startLine, part.endLine] : (part?.name ?? null),
	]);

/** A declaration, and the innermost one around it. */
interface Declared {
	name: string;
	span: ByteSpan;
	owner?: Declared;
}

type Lookup = Array<Declared> | "none" | "several" | "too-many";

const isInside = (inner: ByteSpan, outer: ByteSpan): boolean =>
	outer.start <= inner.start &&
	inner.end <= outer.end &&
	(outer.start !== inner.start || inner.end !== outer.end);

/** Finds a file's declarations by name. */
function declarationsBy(declarations: Array<Declaration>): (name: string) => Lookup {
	const byName = new Map<string, Array<Declared>>();
	const around: Array<Declared> = [];
	const inOrder = [...declarations].sort(
		({ span: a }, { span: b }) => a.start - b.start || b.end - a.end,
	);
	for (const { name, span } of inOrder) {
		while (around.length > 0 && !isInside(span, around.at(-1)?.span ?? span)) {
			around.pop();
		}
		const declared = { name, span, owner: around.at(-1) };
		around.push(declared);
		const known = byName.get(name) ?? [];
		byName.set(name, known);
		known.push(declared);
	}

	/** The declarations of a name right in a scope, or else the ones in a single place below it. */
	const scan = (name: string, scope: Declared | undefined): Lookup => {
		const outermost: Array<Declared> = [];
		for (const declared of byName.get(name) ?? []) {
			const last = outermost.at(-1);
			if (
				(scope === undefined || isInside(declared.span, scope.span)) &&
				(last === undefined || !isInside(declared.span, last.span))
			) {
				outermost.push(declared);
			}
		}
		const direct = outermost.filter(({ owner }) => owner === scope);
		const found = direct.length > 0 ? direct : outermost;
		if (found.length === 0) {
			return "none";
		}
		if (new Set(found.map(({ owner }) => owner)).size > 1) {
			return "several";
		}
		return found.length > MAX_DECLARATIONS ? "too-many" : found;
	};
	/** What was found in each scope, so many citations of one name scan its declarations once. */
	const known = new Map<Declared | undefined, Map<string, Lookup>>();
	const lookUp = (name: string, scope?: Declared): Lookup => {
		const inScope = known.get(scope) ?? new Map<string, Lookup>();
		known.set(scope, inScope);
		const found = inScope.get(name) ?? scan(name, scope);
		inScope.set(name, found);
		return found;
	};

	return (name) => {
		// A module's name can have a dot in it, so the whole name goes first.
		const whole = lookUp(name);
		const [first = "", ...rest] = name.split(".");
		if (whole !== "none" || rest.length === 0) {
			return whole;
		}
		let scopes = lookUp(first);
		for (const part of rest) {
			if (typeof scopes === "string") {
				return scopes;
			}
			const inner: Array<Declared> = [];
			for (const scope of scopes) {
				const found = lookUp(part, scope);
				if (found === "several" || found === "too-many") {
					return found;
				}
				inner.push(...(found === "none" ? [] : found));
			}
			scopes = inner.length === 0 ? "none" : inner.length > MAX_DECLARATIONS ? "too-many" : inner;
		}
		return scopes;
	};
}

/** What the tree says of a path, or nothing for a folder. */
function entryFinder(tree: Array<TreeFile>): (path: string) => TreeFile | Found | undefined {
	const byPath = new Map(tree.map((entry) => [entry.path, entry]));
	/** Every folder of the revision, made once a path has no file. */
	let folders: Set<string> | undefined;
	const foldersOf = () => {
		const all = new Set<string>();
		for (const { path } of tree) {
			let end = path.lastIndexOf("/");
			while (end !== -1 && !all.has(path.slice(0, end))) {
				all.add(path.slice(0, end));
				end = path.lastIndexOf("/", end - 1);
			}
		}
		return all;
	};
	return (path) => {
		const entry = byPath.get(path);
		if (entry !== undefined) {
			return entry.mode === SUBMODULE_MODE
				? { reason: `${quoted(path)} is a submodule, which is another repository` }
				: entry;
		}
		folders ??= foldersOf();
		if (folders.has(path)) {
			return undefined;
		}
		for (let end = path.indexOf("/"); end !== -1; end = path.indexOf("/", end + 1)) {
			const above = byPath.get(path.slice(0, end));
			if (above?.mode === LINK_MODE || above?.mode === SUBMODULE_MODE) {
				return { reason: `${quoted(above.path)} above it is a link or a submodule` };
			}
		}
		return { reason: `there is no file ${quoted(path)}`, missing: "file" };
	};
}

/** Why a name of a file can't be found, from what the engine read of the file. */
function noName(path: string, name: string, syntax: Capabilities["syntax"] | undefined): Found {
	switch (syntax?.status) {
		case "available":
			return { reason: `${quoted(path)} declares no ${quoted(name)}`, missing: "name" };
		case "partial":
			return {
				reason: `Mergemap found no ${quoted(name)} in ${quoted(path)}, and couldn't read all of it`,
			};
		default:
			return { reason: `Mergemap reads no names in ${quoted(path)}, so link to its lines` };
	}
}

/** Reads what each section of one revision cites, and looks it up in that revision alone. */
async function citeRevision(
	repository: Pick<GitRepository, "texts">,
	comparisonId: string,
	side: Side,
	sections: Array<DescribedSection>,
	{ tree, files }: CitedRevision,
	{ facts, coverage }: Pick<Answer, "facts" | "coverage">,
): Promise<CitedSections> {
	const entryAt = entryFinder(tree);
	const fileByPath = new Map(files.map((file) => [file.path, file]));
	const cited: CitedSections = { of: new Map(), unread: new Set() };
	const foundBy = new Map<string, Found>();
	/** The places that need a file's text, by its blob. */
	const waiting = new Map<string, Array<{ key: string; place: Place; file: SideFile }>>();

	/** Looks a place up as far as the tree goes. Nothing for a folder, which nobody cites. */
	const look = (key: string, place: Place): boolean => {
		if (foundBy.has(key)) {
			return true;
		}
		const entry = entryAt(place.path);
		if (entry === undefined) {
			return false;
		}
		if (!("blob" in entry)) {
			foundBy.set(key, entry);
			return true;
		}
		const file = fileByPath.get(place.path);
		if (file === undefined) {
			throw new Error(`The comparison doesn't list ${place.path} on its ${side} side.`);
		}
		const { fileId, blob } = file;
		const target = { kind: "file" } as const;
		foundBy.set(key, { anchors: [{ comparisonId, fileId, blob, state: "current", target }] });
		if (place.part !== undefined) {
			const others = waiting.get(blob) ?? [];
			waiting.set(blob, others);
			others.push({ key, place, file });
		}
		return true;
	};

	let read = 0;
	const keysOf = new Map<DescribedSection, Array<Omit<Cited, "found"> & { reason?: string }>>();
	for (const section of sections) {
		const own = new Map<string, Omit<Cited, "found"> & { reason?: string }>();
		for (const citation of citationsIn(section.text, section.path)) {
			if (read === CITATION_LIMIT) {
				cited.unread.add(section.path);
				break;
			}
			const { written } = citation;
			if ("unclear" in citation) {
				const reason =
					citation.unclear === "outside"
						? "it leads out of the repository"
						: "it has a `%` that stands for no character";
				own.set(written, { written, reason });
			} else {
				const { place } = citation;
				const key = placeKey(place);
				if (!look(key, place)) {
					continue;
				}
				if (!own.has(key)) {
					own.set(key, { written, key, place });
				}
			}
			read += 1;
		}
		keysOf.set(section, [...own.values()]);
	}

	const wantedFiles = new Set([...waiting.values()].flat().map(({ file }) => file.fileId));
	const declarations = new Map<string, Array<Declaration>>();
	for (const message of facts) {
		if (message.side === side && wantedFiles.has(message.fileId)) {
			const known = declarations.get(message.fileId) ?? [];
			declarations.set(message.fileId, known);
			// One at a time, since a call can't take as many arguments as a file can have names.
			for (const declaration of message.declarations) {
				known.push(declaration);
			}
		}
	}
	const syntax = new Map<string, Capabilities["syntax"]>();
	for (const { side: on, coverage: record } of coverage) {
		if (on === side && record.scope.kind === "file") {
			syntax.set(record.scope.fileId, record.capabilities.syntax);
		}
	}

	/** Looks a part of a file up in its text. */
	const lookIn = async (
		{ path, part }: Place,
		{ fileId, blob }: SideFile,
		table: LineTable,
		declared: (name: string) => Lookup,
	): Promise<Found> => {
		let spans: Array<ByteSpan>;
		if (part === undefined) {
			throw new Error(`The whole of ${path} needs no text.`);
		} else if (part.kind === "lines") {
			const { startLine, endLine } = part;
			if (startLine < 1) {
				return { reason: "the first line of a file is 1" };
			}
			const total = table.lines.length;
			if (endLine > total) {
				return {
					reason:
						total === 0 ? `${quoted(path)} is empty` : `${quoted(path)} ends at line ${total}`,
					missing: "lines",
				};
			}
			const start = table.starts[startLine - 1] ?? table.bytes;
			spans = [{ start, end: table.starts[endLine] ?? table.bytes }];
		} else {
			const { name } = part;
			const found = declared(name);
			if (found === "none") {
				return noName(path, name, syntax.get(fileId));
			}
			if (found === "several") {
				return {
					reason: `${quoted(path)} declares ${quoted(name)} in several places, so write its owner too, like \`Owner.name\``,
				};
			}
			if (found === "too-many") {
				return {
					reason: `${quoted(path)} declares ${quoted(name)} more than ${MAX_DECLARATIONS} times`,
				};
			}
			spans = found.map(({ span }) => span);
		}
		const anchors = await anchorsOf({ comparisonId, fileId, blob, side }, table, spans);
		if (anchors === undefined) {
			throw new SnapshotError(
				"invalid-evidence",
				`A declaration points past the text of ${path} on its ${side} side.`,
			);
		}
		return { anchors };
	};

	const blobs = [...waiting.keys()];
	for (let start = 0; start < blobs.length; start += TEXTS_AT_ONCE) {
		const texts = new Map<string, string | undefined>();
		await repository.texts(blobs.slice(start, start + TEXTS_AT_ONCE), (blob, text) =>
			texts.set(blob, text),
		);
		for (const [blob, text] of texts) {
			const table = text === undefined ? undefined : lineTable(text);
			const finders = new Map<string, (name: string) => Lookup>();
			for (const { key, place, file } of waiting.get(blob) ?? []) {
				const { fileId } = file;
				const finder = finders.get(fileId) ?? declarationsBy(declarations.get(fileId) ?? []);
				finders.set(fileId, finder);
				foundBy.set(
					key,
					table === undefined
						? { reason: `${quoted(place.path)} is binary, too large or not in this clone` }
						: await lookIn(place, file, table, finder),
				);
			}
		}
	}

	for (const [section, own] of keysOf) {
		cited.of.set(
			section,
			own.map(({ reason, ...citation }) => ({
				...citation,
				found: foundBy.get(citation.key ?? "") ?? { reason: reason ?? "" },
			})),
		);
	}
	return cited;
}

const anchorsIn = (cited: Array<Cited>): Array<Anchor> =>
	cited.flatMap(({ found }) => ("anchors" in found ? found.anchors : []));

/** The same for two anchors that open the same text, whichever side each is on. */
const textKey = ({ fileId, blob, target }: Anchor): string =>
	JSON.stringify(
		target.kind === "file" ? [fileId] : [fileId, blob, target.startLine, target.endLine],
	);

/** The distinct places of both wordings, the base's first. The head's stays where both are one. */
function joinAnchors(base: Array<Anchor>, head: Array<Anchor>): Array<Anchor> {
	const [old, current] = [base, head].map(
		(anchors) => new Map(anchors.map((anchor) => [textKey(anchor), anchor])),
	);
	return [
		...[...(old ?? [])].flatMap(([key, anchor]) => (current?.has(key) ? [] : [anchor])),
		...(current?.values() ?? []),
	];
}

/** What a summary may quote. The rest of a name could make the sentence read like source code. */
const plainName = /^[A-Za-z0-9_$./-]+$/;
const named = (kind: string, name: string): string | undefined =>
	plainName.test(name) ? `${kind} \`${name}\`` : undefined;

/** Says in a sentence what a broken citation is of, with no path of the file it cites. */
export function findingSummaryOf(
	{ id, scope, owner }: Pick<DescribedSection, "id" | "scope" | "owner">,
	{ part }: Pick<Place, "part">,
	missing: Missing,
): string {
	const section = id === INTRO_ID ? "The opening text" : (named("The section", id) ?? "A section");
	const about = named(`the ${scope}`, owner) ?? `a ${scope}`;
	const lines =
		part?.kind !== "lines"
			? ""
			: part.startLine === part.endLine
				? `line ${part.startLine}`
				: `lines ${part.startLine} to ${part.endLine}`;
	const name = (part?.kind === "name" ? named("", part.name)?.trim() : undefined) ?? "a name";
	const what = {
		file: "a file that the head revision doesn't have",
		lines: `${lines} of a file that is shorter in the head revision`,
		name: `${name}${name === "a name" ? " that" : ", which"} the head revision doesn't have`,
	}[missing];
	return `${section} of ${about} cites ${what}.`;
}

const tellCitation =
	({ path }: DescribedSection, written: string, reason: string) =>
	(at: string): string =>
		`The citation ${quoted(written)} in the description ${quoted(path)} of ${at} has no link: ${reason}.`;

const tellUnread =
	(path: string) =>
	(at: string): string =>
		`The description ${quoted(path)} of ${at} has citations that weren't read, since Mergemap reads ${CITATION_LIMIT.toLocaleString("en-US")} in a revision.`;

const citedBy = ({ of }: CitedSections, section: DescribedSection | undefined) =>
	(section && of.get(section)) ?? [];

/**
 * Gives each behavior change the places its wording cites, each looked up only in the revision
 * the wording is of. A citation that both revisions have, and that only the head broke, is
 * evidence. Whatever Mergemap can't tell is a problem, and never evidence.
 *
 * @param on The comparison, the head commit and when it was committed.
 */
export async function citeStatements(
	repository: Pick<GitRepository, "texts">,
	on: { comparisonId: string; head: string; recordedAt: string },
	statements: Array<DescribedStatement>,
	revisions: Record<Side, CitedRevision>,
	answer: Pick<Answer, "facts" | "coverage">,
): Promise<CitedBehavior> {
	const cite = (side: Side) =>
		citeRevision(
			repository,
			on.comparisonId,
			side,
			statements.flatMap((statement) => statement[side] ?? []),
			revisions[side],
			answer,
		);
	const [base, head] = [await cite("old"), await cite("new")];

	const changes: Array<BehaviorChange> = [];
	const evidence: Array<Evidence> = [];
	const inHead: Array<(at: string) => string> = [];
	const inBase: Array<{ tell: (at: string) => string; isShown: boolean }> = [];
	for (const { old, new: current, change } of statements) {
		const [before, after] = [citedBy(base, old), citedBy(head, current)];
		if (change !== undefined) {
			changes.push({ ...change, anchors: joinAnchors(anchorsIn(before), anchorsIn(after)) });
		}
		for (const { written, found } of before) {
			if (old !== undefined && "reason" in found) {
				inBase.push({
					tell: tellCitation(old, written, found.reason),
					isShown: change !== undefined,
				});
			}
		}
		if (current === undefined) {
			continue;
		}
		const held = new Map(before.map(({ key, found }) => [key, found]));
		for (const { written, key, place, found } of after) {
			if ("anchors" in found) {
				continue;
			}
			inHead.push(tellCitation(current, written, found.reason));
			const earlier = key === undefined ? undefined : held.get(key);
			if (
				key !== undefined &&
				place !== undefined &&
				found.missing !== undefined &&
				earlier !== undefined &&
				"anchors" in earlier
			) {
				evidence.push({
					id: evidenceIdOf(current.entity, current.id, key),
					kind: "rule",
					revision: on.head,
					source: "personal-runner",
					recordedAt: on.recordedAt,
					summary: findingSummaryOf(current, place, found.missing),
					anchors: earlier.anchors,
				});
			}
		}
	}

	inHead.push(...[...head.unread].map(tellUnread));
	inBase.push(...[...base.unread].map((path) => ({ tell: tellUnread(path), isShown: true })));
	const [baseSentences, headSentences] = [
		new Set(inBase.map(({ tell }) => tell(""))),
		new Set(inHead.map((tell) => tell(""))),
	];
	return {
		changes,
		evidence,
		problems: [
			...new Set([
				...inHead.map((tell) =>
					tell(baseSentences.has(tell("")) ? "both revisions" : "the head revision"),
				),
				// Of a wording the page doesn't show, a problem the change solved is nobody's any more.
				...inBase.flatMap(({ tell, isShown }) =>
					isShown && !headSentences.has(tell("")) ? [tell("the base revision")] : [],
				),
			]),
		],
	};
}
