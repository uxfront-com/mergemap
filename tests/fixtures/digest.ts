import { createHash } from "node:crypto";

// An anchor's `contextDigest` and a pattern's `manifestDigest` have their one definition in
// `packages/review/src/digest.ts`. This file holds the hashes that aren't the review's.

const hash = (algorithm: "sha1" | "sha256", data: string | Uint8Array): string =>
	createHash(algorithm).update(data).digest("hex");

/** The ID Git gives a blob with these bytes. */
export function gitBlobId(bytes: Uint8Array): string {
	return hash("sha1", Buffer.concat([Buffer.from(`blob ${bytes.byteLength}\0`), bytes]));
}

/** A pattern's ID in its comparison. */
export const patternId = (comparisonId: string, ruleId: string): string =>
	`${comparisonId}/${ruleId}`;

/** A digest that stands for nothing, where no definition gives a real one: the hash of a label. */
export const standInDigest = (label: string): string => `sha256:${hash("sha256", label)}`;

/** An object ID that stands for nothing: a revision, or a blob with no source text. */
export const standInObjectId = (label: string): string => hash("sha1", label);
