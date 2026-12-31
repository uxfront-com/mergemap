import type { LinesTarget } from "@mergemap/contracts";

import { splitLines } from "./digest";

/** The most lines of a file that are read at once. */
export const MAX_LINES = 200;

/** Lines of one side of a file, both ends included. */
export type LineRange = Pick<LinesTarget, "side" | "startLine" | "endLine">;

/** Some lines of a file, in the order they have there. */
export interface FileLines {
	/** The number of the first one, from 1. */
	firstLine: number;
	/** Each with the `\n` it ends in, as a patch has them. */
	lines: Array<string>;
}

/**
 * Reads a range of a text. A long one gives its first `MAX_LINES` lines, one that goes past the end
 * gives fewer, and one that starts there gives nothing.
 */
export function linesIn(
	text: string,
	{ startLine, endLine }: Pick<LineRange, "startLine" | "endLine">,
): FileLines | undefined {
	const last = Math.min(endLine, startLine + MAX_LINES - 1);
	const lines = splitLines(text).slice(startLine - 1, last);
	return lines.length === 0 ? undefined : { firstLine: startLine, lines };
}
