import { validate } from "@mergemap/contracts";
import type { Codespace, Subsystem, System } from "@mergemap/contracts";

/** The only version of `codespace.json` this package reads. */
const FORMAT_VERSION = 1;

/** A subsystem that owns a file, and the system it's in. */
export interface Owner {
	system: System;
	subsystem: Subsystem;
}

/** A `codespace.json` that can be used, or what is wrong with it, to follow its name. */
export type CodespaceReading = { ok: true; value: Codespace } | { ok: false; problem: string };

const unusable = (problem: string): CodespaceReading => ({ ok: false, problem });

/** Where a parser says JSON goes wrong. The rest of its message can quote the text. */
function placeOf(error: unknown): string {
	const [, line, column] = /\(line (\d+) column (\d+)\)$/.exec(String(error)) ?? [];
	return line === undefined ? "" : ` at line ${line}, column ${column}`;
}

/** The first value that is there twice. */
function repeated(ids: Array<string>): string | undefined {
	const seen = new Set<string>();
	return ids.find((id) => seen.size === seen.add(id).size);
}

/** A path with no slash at its end, which a folder may have. */
const withoutSlash = (path: string): string => path.replace(/\/$/, "");

/** Whether a path has a name between all its slashes, and none that means another folder. */
const isPlain = (path: string): boolean =>
	!withoutSlash(path)
		.split("/")
		.some((name) => ["", ".", ".."].includes(name));

/** What no schema can say is wrong with a document: an ID used twice, or a path Git never gives. */
function problemIn({ systems }: Codespace): string | undefined {
	const subsystems = systems.flatMap((system) => system.subsystems);
	const system = repeated(systems.map(({ id }) => id));
	if (system !== undefined) {
		return `gives two systems the ID ${JSON.stringify(system)}`;
	}
	const subsystem = repeated(subsystems.map(({ id }) => id));
	if (subsystem !== undefined) {
		return `gives two subsystems the ID ${JSON.stringify(subsystem)}`;
	}
	const path = subsystems.flatMap(({ paths }) => paths).find((it) => !isPlain(it));
	return path === undefined
		? undefined
		: `has the path ${JSON.stringify(path)}, which has to start at the root of the repository, with no ".", ".." or empty name in it`;
}

/** Reads the text of a `codespace.json`. A text that can't be used is a result, never an error. */
export function readCodespace(text: string): CodespaceReading {
	let document: unknown;
	try {
		document = JSON.parse(text);
	} catch (error) {
		if (text.startsWith("\uFEFF")) {
			return unusable("starts with a byte order mark, which JSON doesn't allow");
		}
		return unusable(`isn't valid JSON${placeOf(error)}`);
	}
	// The version comes first, since another version may have another shape.
	const version: unknown =
		typeof document === "object" && document !== null && "version" in document
			? document.version
			: undefined;
	if (Number.isInteger(version) && version !== FORMAT_VERSION) {
		return unusable(`has version ${version}, and this Mergemap reads version ${FORMAT_VERSION}`);
	}
	const result = validate("codespace", document);
	if (!result.ok) {
		const [issue] = result.issues;
		return unusable(`breaks its format: ${issue?.path || "the document"} ${issue?.message}`);
	}
	const problem = problemIn(result.value);
	return problem === undefined ? result : unusable(problem);
}

/** What a codespace defines, and who it says owns a file. */
export interface CodespaceTopology {
	systems: Array<System>;
	subsystems: Array<Subsystem>;
	/**
	 * Each subsystem with a path that is the file, or a folder above it. An overlap gives several,
	 * since a longer path doesn't win over a shorter one.
	 */
	ownersOf(path: string): Array<Owner>;
}

/** Every subsystem a codespace defines, in its order, with the paths it owns. */
const definitions = ({ systems }: Codespace): Array<Owner & { paths: Array<string> }> =>
	systems.flatMap(({ id: systemId, name: systemName, subsystems }) =>
		subsystems.map(({ id, name, paths }) => ({
			system: { id: systemId, name: systemName },
			subsystem: { id, name, systemId },
			paths,
		})),
	);

/** Indexes a codespace by path, so finding a file's owners takes a look at each folder above it. */
export function codespaceTopology(codespace: Codespace): CodespaceTopology {
	const defined = definitions(codespace);
	const claims = new Map<string, Set<Owner>>();
	for (const { paths, ...owner } of defined) {
		for (const path of paths.map(withoutSlash)) {
			claims.set(path, (claims.get(path) ?? new Set()).add(owner));
		}
	}
	return {
		systems: codespace.systems.map(({ id, name }) => ({ id, name })),
		subsystems: defined.map(({ subsystem }) => subsystem),
		ownersOf(path) {
			const names = path.split("/");
			const found = names.flatMap((_, index) => [
				...(claims.get(names.slice(0, index + 1).join("/")) ?? []),
			]);
			return [...new Set(found)];
		},
	};
}

/** A folder by its path, with a name for the root, whose path is empty. */
const nameOf = (folder: string): string => folder || "Repository root";

/**
 * The owner a file gets with no codespace, from its folders: its top-level folder is the system,
 * and the folder below that one the subsystem. A written ID has no colon, so none is ever equal.
 */
export function directoryOwner(path: string): Owner {
	const folders = path.split("/").slice(0, -1);
	const [top = ""] = folders;
	const folder = folders.slice(0, 2).join("/");
	const system = { id: `inferred-system:${top}`, name: nameOf(top) };
	return {
		system,
		subsystem: { id: `inferred-subsystem:${folder}`, name: nameOf(folder), systemId: system.id },
	};
}
