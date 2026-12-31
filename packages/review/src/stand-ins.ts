/**
 * What stands for a name that was withheld before a snapshot left the reviewer's machine. The
 * sender writes with it and a reader recognizes with it, so its form is only here. A position counts
 * from 1, in the order of the manifest.
 */
export const standIns = {
	/** A file's path. A file that moved has another one for its old path. */
	file: (position: number, side: "current" | "old" = "current"): string =>
		`withheld/file-${position}${side === "old" ? "-old" : ""}`,
	/** The folder of a coverage record. */
	root: (position: number): string => `withheld/root-${position}`,
	systemId: (position: number): string => `withheld-system-${position}`,
	systemName: (position: number): string => `Withheld system ${position}`,
	subsystemId: (position: number): string => `withheld-subsystem-${position}`,
	subsystemName: (position: number): string => `Withheld subsystem ${position}`,
	/** What an edge leads to, when that wasn't found. */
	reference: "withheld-reference",
} as const;

/** What a stand-in stands for. */
export type StandIn =
	| { kind: "file"; position: number; side: "current" | "old" }
	| { kind: "system" | "subsystem"; position: number }
	| { kind: "reference" };

const path = /^withheld\/file-([1-9]\d*)(-old)?$/;
const area = /^Withheld (system|subsystem) ([1-9]\d*)$/;

/**
 * Reads the stand-in of a path, a name or a reference, or nothing for any other text. A real file
 * with exactly that path reads as withheld too, since only its form tells them apart.
 */
export function readStandIn(text: string): StandIn | undefined {
	const [, filePosition, old] = path.exec(text) ?? [];
	if (filePosition !== undefined) {
		return {
			kind: "file",
			position: Number(filePosition),
			side: old === undefined ? "current" : "old",
		};
	}
	const [, kind, areaPosition] = area.exec(text) ?? [];
	if (kind === "system" || kind === "subsystem") {
		return { kind, position: Number(areaPosition) };
	}
	return text === standIns.reference ? { kind: "reference" } : undefined;
}
