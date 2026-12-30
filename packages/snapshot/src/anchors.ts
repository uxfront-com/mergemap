import type { Anchor, ByteSpan } from "@mergemap/contracts";
import { contextDigest, splitLines } from "@mergemap/review";

import type { Side } from "./messages";

/** A text's lines, with the byte each one starts at. Spans count bytes, and strings don't. */
export interface LineTable {
	lines: Array<string>;
	starts: Array<number>;
	bytes: number;
}

export function lineTable(text: string): LineTable {
	const lines = splitLines(text);
	const starts: Array<number> = [];
	let bytes = 0;
	for (const line of lines) {
		starts.push(bytes);
		bytes += Buffer.byteLength(line);
	}
	return { lines, starts, bytes };
}

/** The number, from 1, of the line that holds a byte. A byte past the end is on the last line. */
function lineAt(starts: Array<number>, byte: number): number {
	let low = 0;
	let high = starts.length;
	while (low < high) {
		const middle = (low + high) >>> 1;
		if ((starts[middle] ?? 0) <= byte) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}
	return low;
}

/** The lines a span touches, or nothing when it isn't in the text. */
function linesOf({ starts, bytes }: LineTable, span: ByteSpan) {
	const { start, end } = span;
	if (start > end || end > bytes || starts.length === 0) {
		return undefined;
	}
	// An empty span has no last byte, and is on the line it starts on.
	return {
		startLine: lineAt(starts, start),
		endLine: lineAt(starts, Math.max(start, end - 1)),
	};
}

/**
 * The anchors of some spans of one text, in the order of their lines. Spans on the same lines make one anchor. It is
 * nothing when a span isn't in the text.
 */
export async function anchorsOf(
	place: Pick<Anchor, "comparisonId" | "fileId" | "blob"> & { side: Side },
	table: LineTable,
	spans: Array<ByteSpan>,
): Promise<Array<Anchor> | undefined> {
	const { side, ...file } = place;
	const ranges = new Map<string, { startLine: number; endLine: number }>();
	for (const span of spans) {
		const range = linesOf(table, span);
		if (range === undefined) {
			return undefined;
		}
		ranges.set(`${range.startLine}-${range.endLine}`, range);
	}
	const sorted = [...ranges.values()].sort(
		(a, b) => a.startLine - b.startLine || a.endLine - b.endLine,
	);
	return Promise.all(
		sorted.map(async ({ startLine, endLine }): Promise<Anchor> => ({
			...file,
			state: "current",
			target: {
				kind: "lines",
				side,
				startLine,
				endLine,
				contextDigest: await contextDigest(table.lines, startLine, endLine),
			},
		})),
	);
}
