import { createHash } from "node:crypto";

/** How many lines above and below an anchor's range its context digest covers: Git's default. */
const contextLines = 3;

const hash = (algorithm: "sha1" | "sha256", data: string | Uint8Array): string =>
	createHash(algorithm).update(data).digest("hex");

const sha256 = (text: string): string => `sha256:${hash("sha256", text)}`;

/** Orders two strings by code point, which is the order of their UTF-8 bytes. */
export const byCodePoint = (a: string, b: string): number =>
	Buffer.compare(Buffer.from(a), Buffer.from(b));

/** The ID Git gives a blob with these bytes. */
export function gitBlobId(bytes: Uint8Array): string {
	return hash("sha1", Buffer.concat([Buffer.from(`blob ${bytes.byteLength}\0`), bytes]));
}

/** A text's lines, each with its `\n`, so the lines put together are the text. */
export function splitLines(text: string): Array<string> {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** A line anchor's context digest: its range, and up to 3 lines on each side of it. */
export function contextDigest(lines: Array<string>, startLine: number, endLine: number): string {
	const before = lines.slice(Math.max(0, startLine - 1 - contextLines), startLine - 1);
	const range = lines.slice(startLine - 1, endLine);
	const after = lines.slice(endLine, endLine + contextLines);
	return sha256(JSON.stringify([before.join(""), range.join(""), after.join("")]));
}

/** A pattern's ID in its comparison. */
export const patternId = (comparisonId: string, ruleId: string): string =>
	`${comparisonId}/${ruleId}`;

/** A pattern's manifest digest, over each candidate and its patch digest. */
export function manifestDigest(
	pattern: { ruleId: string; ruleVersion: string; comparisonId: string },
	candidates: Array<{ fileId: string; patchDigest: string }>,
): string {
	const pairs = candidates
		.map(({ fileId, patchDigest }) => [fileId, patchDigest] as const)
		.sort(([a], [b]) => byCodePoint(a, b));
	return sha256(JSON.stringify([pattern.ruleId, pattern.ruleVersion, pattern.comparisonId, pairs]));
}

/** A digest that stands for nothing, where no definition gives a real one: the hash of a label. */
export const standInDigest = (label: string): string => sha256(label);

/** An object ID that stands for nothing: a revision, or a blob with no source text. */
export const standInObjectId = (label: string): string => hash("sha1", label);
