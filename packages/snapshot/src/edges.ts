import type {
	Anchor,
	ByteSpan,
	Capabilities,
	DependencyEdge,
	FactsMessage,
	FileSpan,
	Reference,
} from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { byCodePoint, UNCHANGED_LIMIT } from "@mergemap/graph";

import { anchorsOf, lineTable } from "./anchors";
import { SnapshotError } from "./error";
import type { Answer, Side } from "./messages";

/** A file as one side has it. */
export interface SideFile {
	fileId: string;
	path: string;
	blob: string;
	changed: boolean;
}

/** The file with an ID on a side, or nothing when the comparison has none there. */
export type FindFile = (side: Side, fileId: string) => SideFile | undefined;

/** What one side says of an edge. */
interface Sighting {
	side: Side;
	edge: DependencyEdge;
	source: SideFile;
	spans: Array<ByteSpan>;
	/** The places in other files of the side that the edge goes through. */
	via: Array<FileSpan>;
}

/** One edge of the snapshot, as each side that has it says it is. */
type Link = { old?: Sighting; new?: Sighting };

/** An edge of the snapshot before its anchors, and the sightings that give them. */
interface Joined {
	edge: DependencyEdge;
	sightings: Array<Sighting>;
	/** Whether the two sides are known to differ on it. */
	differs: boolean;
}

/** The edges a review holds. */
export interface AssembledEdges {
	edges: Array<DependencyEdge>;
	/** How many more links between unchanged files the change affects. */
	leftOut: number;
}

/** How many texts are in memory at once. */
const TEXTS_AT_ONCE = 200;

const invalid = (edge: DependencyEdge, problem: string): SnapshotError =>
	new SnapshotError("invalid-evidence", `The edge ${edge.id} ${problem}.`);

/** The edges of one side by ID, each checked against the files the side has. */
function sightingsOf(
	facts: Array<FactsMessage>,
	side: Side,
	findFile: FindFile,
): Map<string, Sighting> {
	const sightings = new Map<string, Sighting>();
	for (const message of facts.filter((it) => it.side === side)) {
		for (const { edge, spans, via = [] } of message.edges) {
			const source = findFile(side, edge.sourceFileId);
			if (source === undefined || edge.sourceFileId !== message.fileId) {
				throw invalid(edge, `doesn't start at a file its ${side} side has`);
			}
			if (edge.target.kind === "file" && findFile(side, edge.target.fileId) === undefined) {
				throw invalid(edge, `ends at a file its ${side} side doesn't have`);
			}
			if (via.some(({ fileId }) => findFile(side, fileId) === undefined)) {
				throw invalid(edge, `goes through a file its ${side} side doesn't have`);
			}
			if (spans.length === 0) {
				throw invalid(edge, "has no place in the text, so nothing says which side it's on");
			}
			const known = sightings.get(edge.id);
			sightings.set(edge.id, {
				side,
				edge,
				source,
				spans: [...(known?.spans ?? []), ...spans],
				via: [...(known?.via ?? []), ...via],
			});
		}
	}
	return sightings;
}

/** What two sightings share when only the status of the evidence can differ. */
const relationOf = ({ producer, kind, sourceFileId, target }: DependencyEdge): string =>
	JSON.stringify([
		producer.id,
		kind,
		sourceFileId,
		target.kind,
		target.kind === "file" ? target.fileId : target.reference,
	]);

/** Joins the two sides: by ID first, and what is left by everything but the status. */
function linksOf(old: Map<string, Sighting>, new_: Map<string, Sighting>): Array<Link> {
	const links: Array<Link> = [];
	const unmatched = new Map<string, Array<Sighting>>();
	for (const [id, sighting] of old) {
		const same = new_.get(id);
		if (same !== undefined) {
			links.push({ old: sighting, new: same });
			continue;
		}
		const relation = relationOf(sighting.edge);
		const others = unmatched.get(relation) ?? [];
		unmatched.set(relation, others);
		others.push(sighting);
	}
	for (const [id, sighting] of new_) {
		if (!old.has(id)) {
			links.push({ old: unmatched.get(relationOf(sighting.edge))?.shift(), new: sighting });
		}
	}
	return [...links, ...[...unmatched.values()].flat().map((sighting) => ({ old: sighting }))];
}

const placeOf = ({ start, end }: ByteSpan): string => `${start}:${end}`;
const nameOf = ({ kind, name }: Reference): string => `${kind} ${name}`;
/** What the facts of a file are found by, for one adapter or for one side. */
const factsKey = (of: string, fileId: string): string => JSON.stringify([of, fileId]);

/** Whether an adapter linked a file's references, at least in part. */
const isLinked = (file: Capabilities | undefined): file is Capabilities =>
	file !== undefined && file.semantics.status !== "unavailable";

/** What one adapter says of a file on one side. */
interface FileFacts {
	references: Array<Reference>;
	names: Set<string>;
	/** The places of the references that lead to a file, and of those that lead nowhere. */
	places: { resolved: Set<string>; unresolved: Set<string> };
}

const noFacts = (): FileFacts => ({
	references: [],
	names: new Set(),
	places: { resolved: new Set(), unresolved: new Set() },
});

/**
 * Whether the head can say what became of an edge that only the base has. It can when the source
 * is gone from it, or when each name that led to the file is accounted for there: one that is left
 * leads to a file, and one that is gone is gone from a file that was read whole and has no new gap,
 * since an unresolved name that the base doesn't have may be the old import, rewritten.
 *
 * Three rewrites still read as removed, since the adapter reports no gap for them: to a name that
 * looks like a package from outside, to an import that is only known at run time, and to a name that
 * a Python package answers for with `__getattr__`.
 */
function headConfirms(
	facts: Array<FactsMessage>,
	headOf: (fileId: string) => Capabilities | undefined,
	findFile: FindFile,
	baseOnly: Array<Sighting>,
): (sighting: Sighting) => boolean {
	const sources = new Set(baseOnly.map(({ edge }) => edge.sourceFileId));
	const factsOf = { old: new Map<string, FileFacts>(), new: new Map<string, FileFacts>() };
	for (const message of facts.filter(({ fileId }) => sources.has(fileId))) {
		const key = factsKey(message.producer.id, message.fileId);
		const known = factsOf[message.side].get(key) ?? noFacts();
		factsOf[message.side].set(key, known);
		for (const reference of message.references) {
			known.references.push(reference);
			known.names.add(nameOf(reference));
		}
		for (const { edge, spans } of message.edges) {
			if (edge.status !== "candidate") {
				for (const span of spans) {
					known.places[edge.status].add(placeOf(span));
				}
			}
		}
	}

	return ({ edge, spans }) => {
		if (findFile("new", edge.sourceFileId) === undefined) {
			return true;
		}
		const head = headOf(edge.sourceFileId);
		if (!isLinked(head)) {
			return false;
		}
		const key = factsKey(edge.producer.id, edge.sourceFileId);
		const places = new Set(spans.map(placeOf));
		const before = factsOf.old.get(key) ?? noFacts();
		const after = factsOf.new.get(key) ?? noFacts();
		const ledHere = before.references.filter(({ span }) => places.has(placeOf(span)));
		const names = new Set(ledHere.map(nameOf));
		const left = after.references.filter((reference) => names.has(nameOf(reference)));
		// A name that is gone may be in the part that wasn't read.
		const isWhole = head.syntax.status === "available";
		if (edge.target.kind !== "file") {
			return left.length > 0 || isWhole;
		}
		const gone = ledHere.filter((reference) => !after.names.has(nameOf(reference)));
		if ((left.length === 0 || gone.length > 0) && !isWhole) {
			return false;
		}
		const goneKinds = new Set(gone.map(({ kind }) => kind));
		const hasNewGap = after.references.some(
			(reference) =>
				goneKinds.has(reference.kind) &&
				!before.names.has(nameOf(reference)) &&
				after.places.unresolved.has(placeOf(reference.span)),
		);
		if (hasNewGap) {
			return false;
		}
		return left.every(({ span }) => after.places.resolved.has(placeOf(span)));
	};
}

/**
 * Whether the side without a borrowed link can say that the link isn't there, or nothing for a link
 * that isn't borrowed.
 *
 * A link is borrowed when its place is a reference that only another producer reported, as an index
 * gives a target to a call that an adapter found. The side may have the same reference and no index
 * to link it, so a missing link there proves little. A producer that compares the sides itself says it
 * with `linksComplete`, and nothing else is asked then.
 */
function borrowedConfirms(
	facts: Array<FactsMessage>,
	coverageOf: (side: Side, fileId: string) => Capabilities | undefined,
	findFile: FindFile,
	oneSided: Array<Sighting>,
): (sighting: Sighting) => boolean | undefined {
	const sources = new Set(oneSided.map(({ edge }) => edge.sourceFileId));
	const factsOf = new Map<string, Array<FactsMessage>>();
	for (const message of facts.filter(({ fileId }) => sources.has(fileId))) {
		const key = factsKey(message.side, message.fileId);
		const known = factsOf.get(key) ?? [];
		factsOf.set(key, known);
		known.push(message);
	}

	return ({ side, edge: { producer, kind, sourceFileId, target }, spans }) => {
		const places = new Set(spans.map(placeOf));
		const here = factsOf.get(factsKey(side, sourceFileId)) ?? [];
		const reportedBy = here.flatMap(({ producer: { id }, references }) =>
			references.filter(({ span }) => places.has(placeOf(span))).map((it) => [id, it] as const),
		);
		if (reportedBy.length === 0 || reportedBy.some(([id]) => id === producer.id)) {
			return undefined;
		}

		const otherSide = side === "old" ? "new" : "old";
		if (findFile(otherSide, sourceFileId) === undefined) {
			return true;
		}
		const coverage = coverageOf(otherSide, sourceFileId);
		if (!isLinked(coverage) || coverage.syntax.status !== "available") {
			return false;
		}
		const there = factsOf.get(factsKey(otherSide, sourceFileId)) ?? [];
		const own = there.filter((message) => message.producer.id === producer.id);
		const isComplete = own.flatMap(({ linksComplete }) => linksComplete ?? []);
		if (isComplete.length > 0) {
			return !isComplete.includes(false);
		}
		const references = there.flatMap((message) => message.references);
		// An adapter that leads to the same file there shows that the link stayed. An index leaves such a
		// link to the adapter, so it has none of its own.
		const isStillThere = there.some(({ edges }) =>
			edges.some(
				({ edge }) =>
					edge.kind === kind &&
					target.kind === "file" &&
					edge.target.kind === "file" &&
					edge.target.fileId === target.fileId,
			),
		);
		if (isStillThere) {
			return false;
		}
		if (own.length === 0) {
			// A name proves nothing here: a renamed function keeps its link to the same file.
			const kinds = new Set(reportedBy.map(([, { kind }]) => kind));
			return !references.some(({ kind }) => kinds.has(kind));
		}
		const names = new Set(reportedBy.map(([, reference]) => nameOf(reference)));
		const linked = new Set(
			own.flatMap(({ edges }) => edges.flatMap((it) => it.spans.map(placeOf))),
		);
		return references
			.filter((reference) => names.has(nameOf(reference)))
			.every(({ span }) => linked.has(placeOf(span)));
	};
}

/**
 * Both sides' edges as one list. Of an edge that only the base has, a link the head can't confirm
 * is `unresolved`, and one that never led to a file is gone unless the head can't say so. A borrowed
 * link that the other side can't confirm is `unresolved` there, and is no known difference.
 */
function joinSides(
	links: Array<Link>,
	headOf: (fileId: string) => Capabilities | undefined,
	confirms: (sighting: Sighting) => boolean,
	borrowed: (sighting: Sighting) => boolean | undefined,
): Array<Joined> {
	return links.flatMap(({ old, new: head }): Array<Joined> => {
		if (head !== undefined && old === undefined && borrowed(head) === false) {
			return [
				{ edge: { ...head.edge, oldStatus: "unresolved" }, sightings: [head], differs: false },
			];
		}
		if (head !== undefined) {
			const oldStatus = old?.edge.status ?? head.edge.status;
			const differs = old === undefined || oldStatus !== head.edge.status;
			const edge = { ...head.edge, ...(oldStatus !== head.edge.status && { oldStatus }) };
			return [{ edge, sightings: old === undefined ? [head] : [old, head], differs }];
		}
		if (old === undefined) {
			return [];
		}
		const { status } = old.edge;
		const isBorrowedConfirmed = borrowed(old);
		const isConfirmed = isBorrowedConfirmed ?? confirms(old);
		const only = {
			sightings: [old],
			differs: isBorrowedConfirmed !== false && isLinked(headOf(old.edge.sourceFileId)),
		};
		if (status === "unresolved") {
			return isConfirmed ? [] : [{ edge: old.edge, ...only }];
		}
		const edge: DependencyEdge = isConfirmed
			? old.edge
			: { ...old.edge, status: "unresolved", oldStatus: status };
		return [{ edge, ...only }];
	});
}

/** What an edge points at in one file. */
interface Place {
	edge: DependencyEdge;
	side: Side;
	file: SideFile;
	spans: Array<ByteSpan>;
}

/** The place of a sighting in each file it goes through, in the order it goes. */
function placesThrough({ edge, side, via }: Sighting, findFile: FindFile): Array<Place> {
	const places = new Map<string, Place>();
	for (const { fileId, span } of via) {
		const file = findFile(side, fileId);
		if (file !== undefined) {
			const place = places.get(fileId) ?? { edge, side, file, spans: [] };
			places.set(fileId, place);
			place.spans.push(span);
		}
	}
	return [...places.values()];
}

/** Reads the text of each place's file, and turns the spans into anchors. */
async function anchorsByPlace(
	repository: Pick<GitRepository, "texts">,
	comparisonId: string,
	places: Array<Place>,
): Promise<Map<Place, Array<Anchor>>> {
	const byBlob = new Map<string, Array<Place>>();
	for (const place of places) {
		const { blob } = place.file;
		const others = byBlob.get(blob) ?? [];
		byBlob.set(blob, others);
		others.push(place);
	}
	const blobs = [...byBlob.keys()];
	const anchors = new Map<Place, Array<Anchor>>();
	for (let start = 0; start < blobs.length; start += TEXTS_AT_ONCE) {
		const texts = new Map<string, string | undefined>();
		await repository.texts(blobs.slice(start, start + TEXTS_AT_ONCE), (blob, text) =>
			texts.set(blob, text),
		);
		for (const [blob, text] of texts) {
			const table = text === undefined ? undefined : lineTable(text);
			for (const place of byBlob.get(blob) ?? []) {
				const { side, edge, file, spans } = place;
				if (table === undefined) {
					throw new SnapshotError(
						"missing-text",
						`The text of ${file.path} on the ${side} side can't be read, and the edge ${edge.id} points into it.`,
					);
				}
				const at = { comparisonId, fileId: file.fileId, blob, side };
				const found = await anchorsOf(at, table, spans);
				if (found === undefined) {
					throw invalid(edge, `points past the text of ${file.path} on its ${side} side`);
				}
				anchors.set(place, found);
			}
		}
	}
	return anchors;
}

/**
 * The edges of a snapshot, from the facts of both sides: those the change touches, at either end or
 * in a file they go through. An edge between unchanged files is here only when the two sides are
 * known to differ on it.
 *
 * An edge on both sides is one, with the head's ID and status, and `oldStatus` where the base's
 * status differs. Its anchors say which sides it's on, and `changedEdges` in `@mergemap/graph` reads
 * from them what the change did to it. Those in the source come first, then those in each file the
 * edge goes through.
 *
 * @throws SnapshotError `invalid-evidence` for an edge that names a file or a place its side
 * doesn't have, and `missing-text` when the text it points into can't be read.
 */
export async function assembleEdges(
	repository: Pick<GitRepository, "texts">,
	comparisonId: string,
	{ facts, coverage }: Pick<Answer, "facts" | "coverage">,
	findFile: FindFile,
): Promise<AssembledEdges> {
	const links = linksOf(sightingsOf(facts, "old", findFile), sightingsOf(facts, "new", findFile));
	const baseOnly = links.flatMap(({ old, new: head }) =>
		old !== undefined && head === undefined ? [old] : [],
	);
	const capabilities = {
		old: new Map<string, Capabilities>(),
		new: new Map<string, Capabilities>(),
	};
	for (const { side, coverage: record } of coverage) {
		if (record.scope.kind === "file") {
			capabilities[side].set(record.scope.fileId, record.capabilities);
		}
	}
	const headOf = (fileId: string) => capabilities.new.get(fileId);
	const confirms = headConfirms(facts, headOf, findFile, baseOnly);
	const headOnly = links.flatMap(({ old, new: head }) =>
		head !== undefined && old === undefined ? [head] : [],
	);
	const borrowed = borrowedConfirms(
		facts,
		(side, fileId) => capabilities[side].get(fileId),
		findFile,
		[...baseOnly, ...headOnly],
	);

	const isChanged = (fileId: string) =>
		(findFile("new", fileId) ?? findFile("old", fileId))?.changed === true;
	const touched: Array<Joined> = [];
	const between: Array<Joined> = [];
	for (const link of joinSides(links, headOf, confirms, borrowed)) {
		const { sourceFileId, target } = link.edge;
		const through = link.sightings.flatMap(({ via }) => via.map(({ fileId }) => fileId));
		const ends = target.kind === "file" ? [sourceFileId, target.fileId] : [sourceFileId];
		if ([...ends, ...through].some(isChanged)) {
			touched.push(link);
		} else if (link.differs) {
			between.push(link);
		}
	}
	between.sort((a, b) => byCodePoint(a.edge.id, b.edge.id));
	const kept = [...touched, ...between.slice(0, UNCHANGED_LIMIT)];

	const placed = kept.map(({ edge, sightings }) => ({
		edge,
		places: [
			...sightings.map(({ edge: own, side, source, spans }) => ({
				edge: own,
				side,
				file: source,
				spans,
			})),
			...sightings.flatMap((sighting) => placesThrough(sighting, findFile)),
		],
	}));
	const anchors = await anchorsByPlace(
		repository,
		comparisonId,
		placed.flatMap(({ places }) => places),
	);
	return {
		edges: placed
			.map(({ edge, places }) => ({
				...edge,
				anchors: places.flatMap((place) => anchors.get(place) ?? []),
			}))
			.sort((a, b) => byCodePoint(a.id, b.id)),
		leftOut: Math.max(0, between.length - UNCHANGED_LIMIT),
	};
}
