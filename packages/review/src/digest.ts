import type {
	BehaviorChange,
	FileChange,
	Pattern,
	PatternTransformation,
} from "@mergemap/contracts";

import { byCodePoint } from "./order";

/**
 * How many unchanged lines go with the ones around them, above and below: in a context digest and
 * in a patch's hunk. Git's default context.
 */
export const CONTEXT_LINES = 3;

/**
 * Splits a text into lines that keep their `\n`, so the text is exactly its lines put together.
 * The last line has no `\n` when the text doesn't end with one, and an empty text has no lines.
 */
export function splitLines(text: string): Array<string> {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** The SHA-256 of a text's UTF-8 bytes, as the contract writes a digest. */
export async function sha256(text: string): Promise<string> {
	const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	const hex = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0"));
	return `sha256:${hex.join("")}`;
}

/** Whether lines `startLine` to `endLine`, counted from 1, are a range of this many lines. */
export function isRange(length: number, startLine: number, endLine: number): boolean {
	return (
		Number.isInteger(startLine) &&
		Number.isInteger(endLine) &&
		startLine >= 1 &&
		endLine >= startLine &&
		endLine <= length
	);
}

/**
 * The digest of a line range with the lines around it: `CONTEXT_LINES` above and as many below,
 * or as many as the text has. An anchor carries it, so it never attaches by line number alone.
 *
 * @param lines A blob's lines, as `splitLines` gives them.
 * @throws RangeError, as a rejection, when the text has no such lines.
 */
export async function contextDigest(
	lines: Array<string>,
	startLine: number,
	endLine: number,
): Promise<string> {
	if (!isRange(lines.length, startLine, endLine)) {
		throw new RangeError(
			`A text of ${lines.length} lines has no lines ${startLine} to ${endLine}.`,
		);
	}
	const before = lines.slice(Math.max(0, startLine - 1 - CONTEXT_LINES), startLine - 1);
	const range = lines.slice(startLine - 1, endLine);
	const after = lines.slice(endLine, endLine + CONTEXT_LINES);
	return sha256(JSON.stringify([before.join(""), range.join(""), after.join("")]));
}

/** How much of a transformation's digest tells one edit of a comparison from another. */
const SHORT_DIGEST = 12;

/**
 * The ID of a pattern: its comparison, its rule and, when the rule says what its edit is, a short
 * digest of that edit. So the same edit keeps its ID on each run, and two edits never share one.
 */
export async function patternId(
	comparisonId: string,
	ruleId: string,
	transformation?: PatternTransformation,
): Promise<string> {
	const id = `${comparisonId}/${ruleId}`;
	if (transformation === undefined) {
		return id;
	}
	const [, hex = ""] = (await sha256(JSON.stringify(transformation))).split(":");
	return `${id}/${hex.slice(0, SHORT_DIGEST)}`;
}

/**
 * The digest of a pattern's candidate manifest. A changed patch, candidate, edit, rule version or
 * comparison each give a new one, which is how a stale preview is found.
 *
 * @param candidates Each candidate's file ID and patch digest, in any order.
 */
export function manifestDigest(
	{
		id,
		ruleId,
		ruleVersion,
		comparisonId,
	}: Pick<Pattern, "id" | "ruleId" | "ruleVersion" | "comparisonId">,
	candidates: Array<{ fileId: string; patchDigest: string }>,
): Promise<string> {
	const pairs = candidates
		.map(({ fileId, patchDigest }) => [fileId, patchDigest] as const)
		.sort(([a], [b]) => byCodePoint(a, b));
	return sha256(JSON.stringify([id, ruleId, ruleVersion, comparisonId, pairs]));
}

/**
 * The digest of a rule at one version. It is the `contextDigest` of a mark that was made with a group
 * and carried to a later comparison, where the group is another one or gone.
 */
export const ruleDigest = (ruleId: string, ruleVersion: string): Promise<string> =>
	sha256(JSON.stringify([ruleId, ruleVersion]));

/**
 * The digest of one file's change: its paths, modes and blob IDs. The IDs fix the exact content,
 * so no diff algorithm or Git setting plays a part, and a binary or a missing blob has one too.
 * It says which change this is, and not whether its text can be read.
 */
export function patchDigest(
	change: Pick<FileChange, "oldPath" | "newPath" | "oldMode" | "newMode" | "oldBlob" | "newBlob">,
): Promise<string> {
	const { oldPath, newPath, oldMode, newMode, oldBlob, newBlob } = change;
	return sha256(JSON.stringify([oldPath, newPath, oldMode, newMode, oldBlob, newBlob]));
}

/**
 * The digest of the behavior a reviewer saw: each change's entity, section and both texts. It is
 * the `contextDigest` of a mark made by hand, so the mark tells when a text has changed since.
 *
 * @param changes The changes of the file and of its owners, in any order. None has a digest too.
 */
export function behaviorDigest(changes: Array<BehaviorChange>): Promise<string> {
	const seen = changes
		.map(({ entity, sectionId, baseText, proposedText }) =>
			JSON.stringify([entity.kind, entity.id, sectionId, baseText, proposedText]),
		)
		.sort(byCodePoint);
	return sha256(JSON.stringify(seen));
}
