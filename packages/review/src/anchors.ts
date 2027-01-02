import { InvalidDocumentError, validate } from "@mergemap/contracts";
import type { Anchor, LinesTarget, SnapshotManifest, Validation } from "@mergemap/contracts";

import { contextDigest, isRange, splitLines } from "./digest";
import type { SourceProvider } from "./ports";

/** One line of a file, on one side of its change. */
export interface FileLine {
	side: LinesTarget["side"];
	/** The line's number in that side's text, from 1. */
	number: number;
}

/** An anchor, or what the review lacks for it: the file, any text on that side, or the line. */
export type AnchorResult =
	| { ok: true; anchor: Anchor }
	| { ok: false; missing: "file" | "side" | "line" };

/**
 * A file's blob on each side, or nothing for a file the manifest doesn't have. A file the review
 * leaves as it is has the same one on both.
 */
export function blobsOf(
	{ files, unchangedFiles }: Pick<SnapshotManifest, "files" | "unchangedFiles">,
	fileId: string,
): { old: string | null; new: string | null } | undefined {
	const changed = files.find((file) => file.fileId === fileId);
	if (changed !== undefined) {
		return { old: changed.oldBlob, new: changed.newBlob };
	}
	const blob = unchangedFiles.find((file) => file.fileId === fileId)?.blob;
	return blob === undefined ? undefined : { old: blob, new: blob };
}

/** Every blob that a manifest names. */
export const blobsIn = ({
	files,
	unchangedFiles,
}: Pick<SnapshotManifest, "files" | "unchangedFiles">): Set<string> =>
	new Set([
		...files.flatMap(({ oldBlob, newBlob }) => [oldBlob, newBlob].filter((blob) => blob !== null)),
		...unchangedFiles.map(({ blob }) => blob),
	]);

/**
 * The anchor of a line, with the digest of the text around it, or of the whole file with no line.
 * A whole file's needs no text, and is on the head's blob unless the file is removed.
 */
export async function anchorAt(
	manifest: SnapshotManifest,
	sources: SourceProvider,
	fileId: string,
	line?: FileLine,
): Promise<AnchorResult> {
	const blobs = blobsOf(manifest, fileId);
	if (blobs === undefined) {
		return { ok: false, missing: "file" };
	}
	const blob = line === undefined ? (blobs.new ?? blobs.old) : blobs[line.side];
	if (blob === null) {
		return { ok: false, missing: "side" };
	}
	const on = { comparisonId: manifest.comparison.id, fileId, blob, state: "current" } as const;
	if (line === undefined) {
		return { ok: true, anchor: { ...on, target: { kind: "file" } } };
	}
	const { side, number } = line;
	const lines = splitLines((await sources.text(blob)) ?? "");
	if (!isRange(lines.length, number, number)) {
		return { ok: false, missing: "line" };
	}
	const digest = await contextDigest(lines, number, number);
	const target = {
		kind: "lines",
		side,
		startLine: number,
		endLine: number,
		contextDigest: digest,
	} as const;
	return { ok: true, anchor: { ...on, target } };
}

/**
 * Checks a document as an anchor: the contract's schema, and the one rule no schema can say,
 * that a line range ends at or after its start.
 */
export function checkAnchor(document: unknown): Validation<Anchor> {
	const result = validate("anchor", document);
	if (result.ok && result.value.target.kind === "lines") {
		const { startLine, endLine } = result.value.target;
		if (endLine < startLine) {
			return {
				ok: false,
				issues: [
					{ path: "/target/endLine", message: `must be at or after startLine ${startLine}` },
				],
			};
		}
	}
	return result;
}

/** The places in a text that each context digest stands for, of ranges of one length. */
async function placesIn(lines: Array<string>, span: number): Promise<Map<string, Array<number>>> {
	const places = new Map<string, Array<number>>();
	for (let startLine = 1; startLine + span <= lines.length; startLine += 1) {
		const digest = await contextDigest(lines, startLine, startLine + span);
		const same = places.get(digest);
		if (same === undefined) {
			places.set(digest, [startLine]);
		} else {
			same.push(startLine);
		}
	}
	return places;
}

/** @throws InvalidDocumentError when the anchor fails `checkAnchor`. */
function requireAnchor(anchor: Anchor): void {
	const checked = checkAnchor(anchor);
	if (!checked.ok) {
		throw new InvalidDocumentError("anchor", checked.issues);
	}
}

/**
 * Returns an anchor as it stands on a blob. A line anchor stays `current` only where its context
 * digest matches: at its own lines on its own blob, or at the one range of another blob with the
 * same lines and the same lines around them. It is `obsolete` where nothing matches, and
 * `outdated` where two or more ranges do. The old line number is never tried without the digest.
 *
 * It sees the new text only. So when the anchor's lines are deleted and the same ones stood in a
 * second place, it goes there. `resolveAnchors` reads the old text too, and doesn't.
 *
 * @param blob The blob to resolve on, with its lines as `splitLines` gives them.
 * @throws InvalidDocumentError when the anchor fails `checkAnchor`.
 */
export async function resolveAnchor(
	anchor: Anchor,
	blob: { id: string; lines: Array<string> },
): Promise<Anchor> {
	requireAnchor(anchor);
	const { target } = anchor;
	if (target.kind === "file") {
		return { ...anchor, blob: blob.id, state: "current" };
	}
	const { lines } = blob;
	const matchesAt = async (startLine: number, endLine: number): Promise<boolean> =>
		isRange(lines.length, startLine, endLine) &&
		(await contextDigest(lines, startLine, endLine)) === target.contextDigest;

	if (blob.id === anchor.blob && (await matchesAt(target.startLine, target.endLine))) {
		return { ...anchor, state: "current" };
	}
	const span = target.endLine - target.startLine;
	const starts = (await placesIn(lines, span)).get(target.contextDigest) ?? [];
	return movedTo(anchor, target, blob.id, starts);
}

/** An anchor on lines, at the one place that its digest stands for on another blob, if it's one. */
function movedTo(
	anchor: Anchor,
	target: LinesTarget,
	blobId: string,
	starts: Array<number>,
): Anchor {
	const [startLine] = starts;
	if (startLine === undefined) {
		return { ...anchor, state: "obsolete" };
	}
	if (starts.length > 1) {
		return { ...anchor, state: "outdated" };
	}
	return {
		...anchor,
		blob: blobId,
		state: "current",
		target: { ...target, startLine, endLine: startLine + target.endLine - target.startLine },
	};
}

/**
 * Returns a file's anchors as they stand on a blob, in their order, as `resolveAnchor` does for one.
 * It reads the old text too: an anchor whose lines stood in two or more places there is `outdated`
 * on another blob, since the place that is left can be the other one. Each place of a text is hashed
 * once for all the anchors of one length.
 *
 * @param was The lines of the blob that the anchors are on.
 * @throws InvalidDocumentError when an anchor fails `checkAnchor`.
 */
export async function resolveAnchors(
	anchors: Array<Anchor>,
	was: Array<string>,
	now: { id: string; lines: Array<string> },
): Promise<Array<Anchor>> {
	const spans = new Map<number, Record<"was" | "now", Map<string, Array<number>>>>();
	const resolved: Array<Anchor> = [];
	for (const anchor of anchors) {
		requireAnchor(anchor);
		const { target } = anchor;
		if (target.kind === "file") {
			resolved.push({ ...anchor, blob: now.id, state: "current" });
			continue;
		}
		const span = target.endLine - target.startLine;
		const places = spans.get(span) ?? {
			was: await placesIn(was, span),
			now: await placesIn(now.lines, span),
		};
		spans.set(span, places);
		const starts = places.now.get(target.contextDigest) ?? [];
		const isSameBlob = now.id === anchor.blob;
		if (isSameBlob && starts.includes(target.startLine)) {
			resolved.push({ ...anchor, state: "current" });
			continue;
		}
		const stood = places.was.get(target.contextDigest) ?? [];
		const isAmbiguous = !isSameBlob && starts.length > 0 && stood.length > 1;
		resolved.push(
			isAmbiguous ? { ...anchor, state: "outdated" } : movedTo(anchor, target, now.id, starts),
		);
	}
	return resolved;
}
