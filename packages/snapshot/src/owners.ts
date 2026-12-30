import type { OwnershipSource } from "@mergemap/contracts";
import { LINK_MODE, SUBMODULE_MODE } from "@mergemap/git";
import type { GitRepository, TreeFile } from "@mergemap/git";
import { codespaceTopology, directoryOwner, readCodespace } from "@mergemap/graph";
import type { CodespaceTopology, Owner } from "@mergemap/graph";

const CODESPACE_PATH = "codespace.json";

/** Who owns each file of one revision, and where that comes from. */
export interface RevisionOwners {
	source: OwnershipSource;
	/** The blob ID of its `codespace.json`, or null when it has none. */
	blob: string | null;
	/** What its `codespace.json` defines. Nothing when the owners are inferred. */
	defined: Pick<CodespaceTopology, "systems" | "subsystems">;
	ownersOf(path: string): Array<Owner>;
}

const entryIn = (files: Array<TreeFile>): TreeFile | undefined =>
	files.find(({ path }) => path === CODESPACE_PATH);

/** Why an entry of a tree can't be read as a `codespace.json`, before its text is. */
function problemOf(entry: TreeFile | undefined, files: Array<TreeFile>): string | undefined {
	switch (entry?.mode) {
		case undefined:
			return files.some(({ path }) => path.startsWith(`${CODESPACE_PATH}/`))
				? "is a folder"
				: undefined;
		case LINK_MODE:
			return "is a symbolic link";
		case SUBMODULE_MODE:
			return "is a submodule";
		default:
			return undefined;
	}
}

/**
 * Reads the owners of both revisions, each from its own tree. A `codespace.json` that can't be
 * used never throws: its revision falls back to folders, and the source says why.
 */
export async function readOwners(
	repository: Pick<GitRepository, "texts">,
	trees: { base: Array<TreeFile>; head: Array<TreeFile> },
): Promise<{ base: RevisionOwners; head: RevisionOwners }> {
	const blobs = [trees.base, trees.head].flatMap((files) => entryIn(files)?.blob ?? []);
	const texts = new Map<string, string | undefined>();
	await repository.texts(blobs, (blob, text) => texts.set(blob, text));

	const ownersAt = (revision: "base" | "head"): RevisionOwners => {
		const files = trees[revision];
		const entry = entryIn(files);
		const blob = entry?.blob ?? null;
		const inferred = (problem?: string): RevisionOwners => ({
			source: {
				source: "directories",
				...(problem !== undefined && {
					problem: `The ${CODESPACE_PATH} of the ${revision} revision ${problem}.`,
				}),
			},
			blob,
			defined: { systems: [], subsystems: [] },
			ownersOf: (path) => [directoryOwner(path)],
		});
		const problem = problemOf(entry, files);
		if (entry === undefined || problem !== undefined) {
			return inferred(problem);
		}
		const text = texts.get(entry.blob);
		if (text === undefined) {
			return inferred("is binary, too large or not in this clone");
		}
		const reading = readCodespace(text);
		if (!reading.ok) {
			return inferred(reading.problem);
		}
		const { ownersOf, ...defined } = codespaceTopology(reading.value);
		return { source: { source: "codespace" }, blob, defined, ownersOf };
	};
	return { base: ownersAt("base"), head: ownersAt("head") };
}

/**
 * The systems and subsystems a snapshot lists: all that the head defines, and each other one that
 * owns a file of the snapshot. Where both revisions define an ID, the head's name and system win.
 */
export function listOwners(
	{ systems, subsystems }: RevisionOwners["defined"],
	owning: Array<Owner>,
): RevisionOwners["defined"] {
	const systemById = new Map(systems.map((system) => [system.id, system]));
	const subsystemById = new Map(subsystems.map((subsystem) => [subsystem.id, subsystem]));
	for (const { system, subsystem } of owning) {
		if (!subsystemById.has(subsystem.id)) {
			subsystemById.set(subsystem.id, subsystem);
			systemById.set(system.id, systemById.get(system.id) ?? system);
		}
	}
	return { systems: [...systemById.values()], subsystems: [...subsystemById.values()] };
}
