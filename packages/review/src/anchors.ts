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

/**
 * Returns an anchor as it stands on a blob. A line anchor stays `current` only where its context
 * digest matches: at its own lines on its own blob, or at the one range of another blob with the
 * same lines and the same lines around them. It is `obsolete` where nothing matches, and
 * `outdated` where two or more ranges do. The old line number is never tried without the digest.
 *
 * @param blob The blob to resolve on, with its lines as `splitLines` gives them.
 * @throws InvalidDocumentError when the anchor fails `checkAnchor`.
 */
export async function resolveAnchor(
	anchor: Anchor,
	blob: { id: string; lines: Array<string> },
): Promise<Anchor> {
	const checked = checkAnchor(anchor);
	if (!checked.ok) {
		throw new InvalidDocumentError("anchor", checked.issues);
	}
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
	const starts: Array<number> = [];
	for (let startLine = 1; startLine + span <= lines.length; startLine += 1) {
		if (await matchesAt(startLine, startLine + span)) {
			starts.push(startLine);
		}
	}
	const [startLine] = starts;
	if (startLine === undefined) {
		return { ...anchor, state: "obsolete" };
	}
	if (starts.length > 1) {
		return { ...anchor, state: "outdated" };
	}
	return {
		...anchor,
		blob: blob.id,
		state: "current",
		target: { ...target, startLine, endLine: startLine + span },
	};
}
