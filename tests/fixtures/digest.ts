import { createHash } from "node:crypto";

// The review's own digests have their one definition in `packages/review/src/digest.ts`. This file
// holds the hashes that aren't the review's.

const sha1 = (data: string | Uint8Array): string => createHash("sha1").update(data).digest("hex");

/** The ID Git gives a blob with these bytes. */
export function gitBlobId(bytes: Uint8Array): string {
	return sha1(Buffer.concat([Buffer.from(`blob ${bytes.byteLength}\0`), bytes]));
}

/** A pattern's ID in its comparison. */
export const patternId = (comparisonId: string, ruleId: string): string =>
	`${comparisonId}/${ruleId}`;

/** An object ID that stands for nothing: a revision, or a blob with no source text. */
export const standInObjectId = (label: string): string => sha1(label);
