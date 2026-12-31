import type {
	Anchor,
	ByteSpan,
	Capabilities,
	DependencyEdge,
	FactsMessage,
	Reference,
} from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { byCodePoint } from "@mergemap/graph";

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

/**
 * How many edges between unchanged files a review holds at most. One changed configuration can move
 * the links of a whole repository, and the manifest has to stay small enough to send.
 */
const UNCHANGED_LIMIT = 2000;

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
		for (const { edge, spans } of message.edges) {
			const source = findFile(side, edge.sourceFileId);
			if (source === undefined || edge.sourceFileId !== message.fileId) {
				throw invalid(edge, `doesn't start at a file its ${side} side has`);
			}
			if (edge.target.kind === "file" && findFile(side, edge.target.fileId) === undefined) {
				throw invalid(edge, `ends at a file its ${side} side doesn't have`);
			}
			if (spans.length === 0) {
				throw invalid(edge, "has no place in the text, so nothing says which side it's on");
			}
			const known = sightings.get(edge.id)?.spans ?? [];
			sightings.set(edge.id, { side, edge, source, spans: [...known, ...spans] });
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
/** What one adapter's facts of a file are found by. */
const factsKey = (producerId: string, fileId: string): string =>
	JSON.stringify([producerId, fileId]);

/** Whether an adapter linked a file's references, at least in part. */
const isLinked = (file: Capabilities | undefined): file is Capabilities =>
	file !== undefined && file.semantics.status !== "unavailable";

/**
 * Whether the head can say what became of an edge that only the base has. It can when the source
 * is gone from it, or when it was read whole and the import is gone or leads to a file.
 */
function headConfirms(
	facts: Array<FactsMessage>,
	headOf: (fileId: string) => Capabilities | undefined,
	findFile: FindFile,
	baseOnly: Array<Sighting>,
): (sighting: Sighting) => boolean {
	const sources = new Set(baseOnly.map(({ edge }) => edge.sourceFileId));
	const factsOf = {
		old: new Map<string, Array<FactsMessage>>(),
		new: new Map<string, Array<FactsMessage>>(),
	};
	for (const message of facts.filter(({ fileId }) => sources.has(fileId))) {
		const key = factsKey(message.producer.id, message.fileId);
		const known = factsOf[message.side].get(key) ?? [];
		factsOf[message.side].set(key, known);
		known.push(message);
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
		const names = new Set(
			(factsOf.old.get(key) ?? []).flatMap(({ references }) =>
				references.filter(({ span }) => places.has(placeOf(span))).map(nameOf),
			),
		);
		const headFacts = factsOf.new.get(key) ?? [];
		const left = headFacts.flatMap(({ references }) =>
			references.filter((reference) => names.has(nameOf(reference))),
		);
		if (left.length === 0) {
			// It may be in the part that wasn't read.
			return head.syntax.status === "available";
		}
		if (edge.target.kind !== "file") {
			return true;
		}
		const linked = new Set(
			headFacts.flatMap(({ edges }) =>
				edges.filter((it) => it.edge.status === "resolved").flatMap((it) => it.spans.map(placeOf)),
			),
		);
		return left.every(({ span }) => linked.has(placeOf(span)));
	};
}

/**
 * Both sides' edges as one list. Of an edge that only the base has, a link the head can't confirm
 * is `unresolved`, and one that never led to a file is gone unless the head can't say so.
 */
function joinSides(
	links: Array<Link>,
	headOf: (fileId: string) => Capabilities | undefined,
	confirms: (sighting: Sighting) => boolean,
): Array<Joined> {
	return links.flatMap(({ old, new: head }): Array<Joined> => {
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
		const isConfirmed = confirms(old);
		const only = { sightings: [old], differs: isLinked(headOf(old.edge.sourceFileId)) };
		if (status === "unresolved") {
			return isConfirmed ? [] : [{ edge: old.edge, ...only }];
		}
		const edge: DependencyEdge = isConfirmed
			? old.edge
			: { ...old.edge, status: "unresolved", oldStatus: status };
		return [{ edge, ...only }];
	});
}

/** Reads the text of each edge's source, and turns the spans into anchors. */
async function anchorsBySighting(
	repository: Pick<GitRepository, "texts">,
	comparisonId: string,
	sightings: Array<Sighting>,
): Promise<Map<Sighting, Array<Anchor>>> {
	const byBlob = new Map<string, Array<Sighting>>();
	for (const sighting of sightings) {
		const { blob } = sighting.source;
		const others = byBlob.get(blob) ?? [];
		byBlob.set(blob, others);
		others.push(sighting);
	}
	const blobs = [...byBlob.keys()];
	const anchors = new Map<Sighting, Array<Anchor>>();
	for (let start = 0; start < blobs.length; start += TEXTS_AT_ONCE) {
		const texts = new Map<string, string | undefined>();
		await repository.texts(blobs.slice(start, start + TEXTS_AT_ONCE), (blob, text) =>
			texts.set(blob, text),
		);
		for (const [blob, text] of texts) {
			const table = text === undefined ? undefined : lineTable(text);
			for (const sighting of byBlob.get(blob) ?? []) {
				const { side, edge, source, spans } = sighting;
				if (table === undefined) {
					throw new SnapshotError(
						"missing-text",
						`The text of ${source.path} on the ${side} side can't be read, and the edge ${edge.id} points into it.`,
					);
				}
				const place = { comparisonId, fileId: source.fileId, blob, side };
				const found = await anchorsOf(place, table, spans);
				if (found === undefined) {
					throw invalid(edge, `points past the text of ${source.path} on its ${side} side`);
				}
				anchors.set(sighting, found);
			}
		}
	}
	return anchors;
}

/**
 * The edges of a snapshot, from the facts of both sides: those the change touches. An edge between
 * two unchanged files is here only when the two sides are known to differ on it.
 *
 * An edge on both sides is one, with the head's ID and status, and `oldStatus` where the base's
 * status differs. Its anchors say which sides it's on. An edge with no anchor on the new side is
 * unknown on the head when its `status` is `unresolved`, and removed otherwise.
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
	const heads = new Map<string, Capabilities>();
	for (const { side, coverage: record } of coverage) {
		if (side === "new" && record.scope.kind === "file") {
			heads.set(record.scope.fileId, record.capabilities);
		}
	}
	const headOf = (fileId: string) => heads.get(fileId);
	const confirms = headConfirms(facts, headOf, findFile, baseOnly);

	const isChanged = (fileId: string) =>
		(findFile("new", fileId) ?? findFile("old", fileId))?.changed === true;
	const touched: Array<Joined> = [];
	const between: Array<Joined> = [];
	for (const link of joinSides(links, headOf, confirms)) {
		const { sourceFileId, target } = link.edge;
		if (isChanged(sourceFileId) || (target.kind === "file" && isChanged(target.fileId))) {
			touched.push(link);
		} else if (link.differs) {
			between.push(link);
		}
	}
	between.sort((a, b) => byCodePoint(a.edge.id, b.edge.id));
	const kept = [...touched, ...between.slice(0, UNCHANGED_LIMIT)];

	const anchors = await anchorsBySighting(
		repository,
		comparisonId,
		kept.flatMap(({ sightings }) => sightings),
	);
	return {
		edges: kept
			.map(({ edge, sightings }) => ({
				...edge,
				anchors: sightings.flatMap((sighting) => anchors.get(sighting) ?? []),
			}))
			.sort((a, b) => byCodePoint(a.id, b.id)),
		leftOut: Math.max(0, between.length - UNCHANGED_LIMIT),
	};
}
