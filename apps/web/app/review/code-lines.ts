import type { FilePatch, PatchHunk, PatchLine } from "@mergemap/contracts";

import { lineName } from "./address";
import type { FileLine } from "./address";

/** One line of a diff, as the reader shows it. */
export interface CodeLine {
	kind: PatchLine["kind"];
	/** The kind in text, so color isn't its only cue. */
	sign: "+" | "−" | "";
	oldNumber?: number;
	newNumber?: number;
	/** The line without its ending. */
	text: string;
	/** What a reader can't see of the line's ending, when it matters. */
	ending?: string;
	/** What a comment on the line is about: the old side of a removed line, or else the new side. */
	at: FileLine;
	/** The line's name on each side that has it, like `new-89`. */
	names: Array<string>;
}

/** The lines of one hunk, and how many unchanged lines come before it. */
export interface CodeHunk {
	skipped: number;
	lines: Array<CodeLine>;
}

const signs = { added: "+", removed: "−", context: "" } as const;

/** Names an ending that would otherwise make two different lines look the same. */
function endingOf({ kind, text }: PatchLine): string | undefined {
	if (!text.endsWith("\n")) {
		return "No line break at the end";
	}
	return kind !== "context" && text.endsWith("\r\n") ? "Windows line break" : undefined;
}

/** Numbers the lines of a patch's hunks. */
export function codeHunks(hunks: Array<PatchHunk>): Array<CodeHunk> {
	let shownTo = 1;
	return hunks.map(({ oldStart, newStart, lines }) => {
		const skipped = newStart - shownTo;
		let old = oldStart;
		let next = newStart;
		const numbered = lines.map((line): CodeLine => {
			const { kind, text } = line;
			const sides: Array<FileLine> = [];
			if (kind !== "added") {
				sides.push({ side: "old", number: old });
				old += 1;
			}
			if (kind !== "removed") {
				sides.push({ side: "new", number: next });
				next += 1;
			}
			return {
				kind,
				sign: signs[kind],
				oldNumber: sides.find(({ side }) => side === "old")?.number,
				newNumber: sides.find(({ side }) => side === "new")?.number,
				text: text.replace(/\r?\n$/, ""),
				ending: endingOf(line),
				at: {
					side: kind === "removed" ? "old" : "new",
					number: kind === "removed" ? old - 1 : next - 1,
				},
				names: sides.map(lineName),
			};
		});
		shownTo = next;
		return { skipped, lines: numbered };
	});
}

const reasons = {
	truncated: "Part of this diff is missing, so it isn't shown.",
	binary: "This is a binary file.",
	inaccessible: "The text of this file isn't available.",
} as const;

/** What the reader says for a patch with no lines, or nothing when it has some. */
export function patchMessage({ content }: FilePatch): string | undefined {
	if (content.kind === "unavailable") {
		return reasons[content.reason];
	}
	return content.hunks.length === 0 ? "Only the path or the mode changed." : undefined;
}
