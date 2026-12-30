import type { Anchor, ByteSpan, DependencyEdge, FactsMessage } from "@mergemap/contracts";
import type { GitRepository } from "@mergemap/git";
import { byCodePoint } from "@mergemap/graph";

import { anchorsOf, lineTable } from "./anchors";
import { SnapshotError } from "./error";
import type { Side } from "./messages";

/** A file as one side has it. */
export interface SideFile {
	fileId: string;
	path: string;
	blob: string;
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
 * The edges of a snapshot, from the facts of both sides. An edge on both sides is one, with the
 * head's ID and status, and `oldStatus` where the base's status differs. Its anchors say which
 * sides it's on.
 *
 * @throws SnapshotError `invalid-evidence` for an edge that names a file or a place its side
 * doesn't have, and `missing-text` when the text it points into can't be read.
 */
export async function assembleEdges(
	repository: Pick<GitRepository, "texts">,
	comparisonId: string,
	facts: Array<FactsMessage>,
	findFile: FindFile,
): Promise<Array<DependencyEdge>> {
	const old = sightingsOf(facts, "old", findFile);
	const new_ = sightingsOf(facts, "new", findFile);
	const sightings = [...old.values(), ...new_.values()];
	const anchors = await anchorsBySighting(repository, comparisonId, sightings);
	return linksOf(old, new_)
		.flatMap((link): Array<DependencyEdge> => {
			const sides = [link.old, link.new].filter((sighting) => sighting !== undefined);
			const kept = sides.at(-1);
			if (kept === undefined) {
				return [];
			}
			const oldStatus = link.old?.edge.status ?? kept.edge.status;
			return [
				{
					...kept.edge,
					...(oldStatus !== kept.edge.status && { oldStatus }),
					anchors: sides.flatMap((sighting) => anchors.get(sighting) ?? []),
				},
			];
		})
		.sort((a, b) => byCodePoint(a.id, b.id));
}
