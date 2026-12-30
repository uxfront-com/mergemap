import { InvalidDocumentError, validate } from "@mergemap/contracts";
import type { Anchor, Validation } from "@mergemap/contracts";

import { contextDigest, isRange } from "./digest";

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
