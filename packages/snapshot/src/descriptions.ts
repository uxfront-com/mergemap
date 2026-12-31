import type { BehaviorEntity } from "@mergemap/contracts";
import { isTreePath, LINK_MODE, SUBMODULE_MODE } from "@mergemap/git";
import type { GitRepository, TreeFile } from "@mergemap/git";

import { readDescription } from "./description";
import type { Description, Section } from "./description";
import { fileIdOf } from "./ids";
import type { RevisionOwners } from "./owners";

const FOLDER = ".mergemap";
const RECORDS = `${FOLDER}/behavior`;
const MAPPING = `${FOLDER}/documents.json`;
/** The only version of the mapping this package reads. */
const MAPPING_VERSION = 1;
/** The largest description or mapping that is read: 256 KiB. */
const SIZE_LIMIT = 256 * 1024;
/**
 * The most that all the descriptions of a revision hold: 16 MiB. Many paths can share one large
 * file, so a small mapping could otherwise add up to more than a snapshot can be saved with.
 */
const TOTAL_LIMIT = 16 * 1024 * 1024;
/** What a section counts for beside its text, since a change has fields of its own. */
const SECTION_COST = 512;
/** How much of a name a message quotes. */
const MAX_QUOTED = 200;
/** How many lines a message lists. */
const MAX_LISTED = 5;

type Revision = "base" | "head";
type Scope = BehaviorEntity["kind"];

/** Who a description is about: the owner as it's written, and what the snapshot calls it. */
export interface Described {
	scope: Scope;
	owner: string;
	entity: BehaviorEntity;
}

/** A section of a description, with where it's written. */
export interface DescribedSection extends Section, Described {
	path: string;
}

/** Why a revision can't tell what some sections say. */
export interface Problem {
	path: string;
	/** What the revision has at the path. Nothing when it has no file there. */
	blob: string | undefined;
	/** What to tell the person who runs the command, given the words for the revision. */
	tell(revision: string): string;
	/** The owner it names itself, if it names one. */
	named?: BehaviorEntity;
	/**
	 * Whose sections could be missing because of it: only the named owner's, also those of the
	 * owners that the path has in the other revision, or anyone's.
	 */
	reach: "named" | "path" | "all";
}

/** What one revision's descriptions say. */
export interface RevisionDescriptions {
	/** In the order of the files, then of the text. Two can have the same owner and ID. */
	sections: Array<DescribedSection>;
	problems: Array<Problem>;
	/** The owners each description file is about. */
	ownersByPath: Map<string, Array<BehaviorEntity>>;
}

/** What `readDescriptions` needs of each revision. */
export interface DescribedRevision {
	files: Array<TreeFile>;
	owners: Pick<RevisionOwners, "source" | "defined">;
}

/** A file's text as a description, or why it can't be one, to follow "it's". */
type Reading<T> = { ok: true; value: T } | Unusable;

/** Something that can't be read, and why. */
interface Unusable {
	ok: false;
	reason: string;
}

const unusable = (reason: string): Unusable => ({ ok: false, reason });

/** A document that the mapping gives an owner. */
interface Mapped {
	path: string;
	scope: Scope;
	owner: string;
}

/** A name from the repository in a message: on one line, and never very long. */
export function quoted(name: string): string {
	const line = name.replaceAll(/\p{Cc}/gu, "�");
	return `\`${line.length > MAX_QUOTED ? `${line.slice(0, MAX_QUOTED)}…` : line}\``;
}

/** Line numbers in words, like "line 4" or "lines 4 and 9". */
export function linesText(lines: Array<number>): string {
	const listed = lines.slice(0, MAX_LISTED).map(String);
	const more = lines.length - listed.length;
	const last = more > 0 ? `${more} more` : listed.pop();
	return listed.length === 0 ? `line ${last}` : `lines ${listed.join(", ")} and ${last}`;
}

const isScope = <T>(value: T): value is T & Scope =>
	value === "system" || value === "subsystem" || value === "file";

const isFilled = <T>(value: T): value is T & string => typeof value === "string" && value !== "";

/** Why an entry of a tree has no text of its own. */
function linkReason(entry: TreeFile | undefined): string | undefined {
	switch (entry?.mode) {
		case LINK_MODE:
			return "it's a symbolic link";
		case SUBMODULE_MODE:
			return "it's a submodule";
		default:
			return undefined;
	}
}

/** One entry of a mapping's list, or nothing when its shape is wrong. */
function readMapped(entry: unknown): Mapped | undefined {
	if (typeof entry !== "object" || entry === null) {
		return undefined;
	}
	if (!("path" in entry) || !("scope" in entry) || !("owner" in entry)) {
		return undefined;
	}
	const { path, scope, owner } = entry;
	return isFilled(path) && isScope(scope) && isFilled(owner) ? { path, scope, owner } : undefined;
}

/** Reads the text of a mapping, or says what is wrong with it. */
function readMapping(text: string): Reading<Array<Mapped>> {
	let document: unknown;
	try {
		document = JSON.parse(text);
	} catch {
		return unusable("it isn't valid JSON");
	}
	if (typeof document !== "object" || document === null) {
		return unusable("it isn't an object");
	}
	if (!("version" in document) || document.version !== MAPPING_VERSION) {
		return unusable(`its \`version\` isn't ${MAPPING_VERSION}, the one this Mergemap reads`);
	}
	if (!("documents" in document) || !Array.isArray(document.documents)) {
		return unusable("it has no list of `documents`");
	}
	const mapped: Array<Mapped> = [];
	for (const [index, entry] of document.documents.entries()) {
		const read = readMapped(entry);
		if (read === undefined) {
			return unusable(
				`document ${index + 1} needs a \`path\`, an \`owner\`, and a \`scope\` that is \`system\`, \`subsystem\` or \`file\``,
			);
		}
		if (!isTreePath(read.path)) {
			return unusable(
				`the path of document ${index + 1} has to start at the root of the repository, with no ".", ".." or empty name in it`,
			);
		}
		mapped.push(read);
	}
	return { ok: true, value: mapped };
}

/** The owner a description names, and why it can't be used, if it can't. */
interface FoundOwner {
	described: Described;
	reason?: string;
}

/** The descriptions of one revision, once every text is read. */
function describe(
	revision: Revision,
	{ files, owners }: DescribedRevision,
	headPaths: ReadonlyMap<string, string>,
	mapping: Reading<Array<Mapped>>,
	textOf: (blob: string) => Reading<Description>,
): RevisionDescriptions {
	const byPath = new Map(files.map((file) => [file.path, file]));
	const result: RevisionDescriptions = { sections: [], problems: [], ownersByPath: new Map() };
	const { sections, problems, ownersByPath } = result;

	let total = 0;

	const unused = (
		path: string,
		reason: string,
		held: Pick<Problem, "named" | "reach">,
		what = "description",
	): void => {
		problems.push({
			path,
			blob: byPath.get(path)?.blob,
			tell: (at) => `The ${what} ${quoted(path)} of ${at} isn't used: ${reason}.`,
			...held,
		});
	};

	const findOwner = (scope: Scope, owner: string): FoundOwner => {
		if (scope !== "file") {
			const { defined, source } = owners;
			const known = scope === "system" ? defined.systems : defined.subsystems;
			const described = { scope, owner, entity: { kind: scope, id: owner } };
			if (known.some(({ id }) => id === owner)) {
				return { described };
			}
			const why =
				source.source === "codespace"
					? "which `codespace.json` doesn't define"
					: "and there's no `codespace.json` to define it that can be used";
			return { described, reason: `it names the ${scope} ${quoted(owner)}, ${why}` };
		}
		const isThere = byPath.has(owner) && byPath.get(owner)?.mode !== SUBMODULE_MODE;
		const moved = headPaths.get(owner);
		// Both sides of a renamed file have the ID of its new path.
		const path = isThere && revision === "head" ? owner : (moved ?? owner);
		const described = { scope, owner, entity: { kind: scope, id: fileIdOf(path) } };
		if (isThere) {
			return { described };
		}
		const why = moved === undefined ? "which isn't a file there" : `which is now ${quoted(moved)}`;
		return { described, reason: `it names the file ${quoted(owner)}, ${why}` };
	};

	const add = (path: string, scope: Scope, owner: string, description: Description): void => {
		const { described, reason } = findOwner(scope, owner);
		const { entity } = described;
		if (reason !== undefined) {
			unused(path, reason, { named: entity, reach: "path" });
			return;
		}
		const size = description.sections.reduce(
			(sum, { text }) => sum + text.length + SECTION_COST,
			0,
		);
		if (total + size > TOTAL_LIMIT) {
			unused(path, "with it, the descriptions there would hold more than 16 MiB", {
				named: entity,
				reach: "named",
			});
			return;
		}
		total += size;
		ownersByPath.set(path, [...(ownersByPath.get(path) ?? []), entity]);
		// One at a time, since a call can't take as many arguments as a text can have sections.
		for (const section of description.sections) {
			sections.push({ ...section, ...described, path });
		}
		const { withoutId } = description;
		if (withoutId.length > 0) {
			problems.push({
				path,
				blob: byPath.get(path)?.blob,
				tell: (at) =>
					`The description ${quoted(path)} of ${at} is used only in part: a section with no ID starts on ${linesText(withoutId)}. End its heading with one, like \`{#retries}\`.`,
				named: entity,
				reach: "named",
			});
		}
	};

	// Git lists a link or a file at a folder's path, and nothing under it.
	for (const folder of [FOLDER, RECORDS]) {
		const entry = byPath.get(folder);
		if (entry !== undefined) {
			unused(folder, linkReason(entry) ?? "it's a file", { reach: "all" }, "folder");
		}
	}
	for (const entry of files.filter(({ path }) => path.startsWith(`${RECORDS}/`))) {
		const { path, blob } = entry;
		const link = linkReason(entry);
		if (!path.toLowerCase().endsWith(".md")) {
			if (link !== undefined) {
				unused(
					path,
					`${link}, and could stand for a folder of descriptions`,
					{ reach: "all" },
					"entry",
				);
			}
			continue;
		}
		const reading = link === undefined ? textOf(blob) : unusable(link);
		if (!reading.ok) {
			unused(path, reading.reason, { reach: "path" });
			continue;
		}
		const { frontMatter } = reading.value;
		const [scope, owner] = [frontMatter?.get("scope"), frontMatter?.get("owner")];
		if (frontMatter === undefined) {
			unused(path, "it doesn't start with front matter between two lines of `---`", {
				reach: "path",
			});
		} else if (!isScope(scope)) {
			unused(path, "its `scope` isn't `system`, `subsystem` or `file`", { reach: "path" });
		} else if (!isFilled(owner)) {
			unused(path, "it has no `owner`", { reach: "path" });
		} else {
			add(path, scope, owner, reading.value);
		}
	}

	if (!mapping.ok) {
		unused(MAPPING, mapping.reason, { reach: "all" }, "mapping");
		return result;
	}
	// Each as a folder's path, to find the ones above a document.
	const links = files.flatMap((file) => (linkReason(file) === undefined ? [] : [`${file.path}/`]));
	for (const { path, scope, owner } of mapping.value) {
		const { entity } = findOwner(scope, owner).described;
		const held = { named: entity, reach: "named" } as const;
		const entry = byPath.get(path);
		if (entry !== undefined) {
			const link = linkReason(entry);
			const reading = link === undefined ? textOf(entry.blob) : unusable(link);
			if (reading.ok) {
				add(path, scope, owner, reading.value);
			} else {
				unused(path, reading.reason, held);
			}
			continue;
		}
		const above = links.find((folder) => path.startsWith(folder));
		const moved = headPaths.get(path);
		if (above !== undefined) {
			unused(path, `${quoted(above.slice(0, -1))} above it is a link or a submodule`, held);
		} else if (moved !== undefined) {
			unused(path, `it's now ${quoted(moved)}, and ${quoted(MAPPING)} has its old path`, held);
		} else {
			// The tree is known whole, so the revision has no such text, and nothing is held back.
			unused(path, `${quoted(MAPPING)} names it, and it isn't there`, { reach: "named" });
		}
	}
	return result;
}

/**
 * Reads the descriptions of both revisions, each from its own tree: the records under
 * `.mergemap/behavior/`, and the documents that `.mergemap/documents.json` maps. One that can't be
 * used never throws, and is a problem in the result.
 *
 * @param headPaths The head's path of each changed file that both revisions have, by its path in
 * the base. The two differ for a renamed file.
 */
export async function readDescriptions(
	repository: Pick<GitRepository, "texts">,
	revisions: Record<Revision, DescribedRevision>,
	headPaths: ReadonlyMap<string, string>,
): Promise<Record<Revision, RevisionDescriptions>> {
	/** Reads many blobs at once, and keeps only what `read` makes of each. */
	const readAll = async <T>(
		blobs: Array<string>,
		read: (text: string) => Reading<T>,
	): Promise<(blob: string) => Reading<T>> => {
		const readings = new Map<string, Reading<T>>();
		await repository.texts(blobs, (blob, text) => {
			if (text !== undefined) {
				readings.set(
					blob,
					Buffer.byteLength(text) > SIZE_LIMIT ? unusable("it's over 256 KiB") : read(text),
				);
			}
		});
		return (blob) => readings.get(blob) ?? unusable("it's binary or not in this clone");
	};

	const mappingEntry = ({ files }: DescribedRevision): TreeFile | undefined =>
		files.find(({ path }) => path === MAPPING);
	const { base, head } = revisions;
	const mappingAt = await readAll(
		[base, head].flatMap((revision) => mappingEntry(revision)?.blob ?? []),
		readMapping,
	);
	const mappingOf = (revision: DescribedRevision): Reading<Array<Mapped>> => {
		const entry = mappingEntry(revision);
		const reason = revision.files.some(({ path }) => path.startsWith(`${MAPPING}/`))
			? "it's a folder"
			: linkReason(entry);
		if (reason !== undefined) {
			return unusable(reason);
		}
		return entry === undefined ? { ok: true, value: [] } : mappingAt(entry.blob);
	};
	const mappings = { base: mappingOf(base), head: mappingOf(head) };

	const wanted = ({ files }: DescribedRevision, mapping: Reading<Array<Mapped>>) => {
		const mapped = new Set(mapping.ok ? mapping.value.map(({ path }) => path) : []);
		return files.flatMap(({ path, blob }) =>
			path.startsWith(`${RECORDS}/`) || mapped.has(path) ? [blob] : [],
		);
	};
	const textOf = await readAll(
		[...wanted(base, mappings.base), ...wanted(head, mappings.head)],
		(text) => ({ ok: true, value: readDescription(text) }),
	);
	return {
		base: describe("base", base, headPaths, mappings.base, textOf),
		head: describe("head", head, headPaths, mappings.head, textOf),
	};
}
