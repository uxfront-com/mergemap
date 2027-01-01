import type { Coverage, SnapshotManifest } from "@mergemap/contracts";
import { isAtUnchangedLimit } from "@mergemap/graph";

import { pathOf } from "./selection";
import { counted } from "./words";

type Covered = Pick<SnapshotManifest, "coverage">;

const words = { partial: "Partly analyzed.", unavailable: "Not analyzed." } as const;

/**
 * What to say of each file that wasn't analyzed whole, by its ID: the file has a coverage record of
 * its own, whose `semantics` isn't `available`. A file with no record of its own is in none.
 */
export const unanalyzed = ({ coverage }: Covered): Map<string, string> =>
	new Map(
		coverage.flatMap(({ scope, capabilities: { semantics } }) =>
			scope.kind === "file" && semantics.status !== "available"
				? [[scope.fileId, `${words[semantics.status]} ${semantics.reason}`] as const]
				: [],
		),
	);

type Held = Covered & Pick<SnapshotManifest, "files" | "unchangedFiles" | "edges">;

/** How the files of a place were analyzed, all in all. A file with no record of its own is `whole`. */
function analysisOf(
	{ coverage }: Covered,
	fileIds: ReadonlySet<string>,
): "whole" | "in-part" | "not-at-all" {
	const statuses = new Map(
		coverage.flatMap(({ scope, capabilities: { semantics } }) =>
			scope.kind === "file" ? [[scope.fileId, semantics.status] as const] : [],
		),
	);
	const held = [...fileIds].map((fileId) => statuses.get(fileId) ?? "available");
	if (held.every((status) => status === "available")) {
		return "whole";
	}
	return held.every((status) => status === "unavailable") ? "not-at-all" : "in-part";
}

/** Whether a file of a place has a call or a route whose other end may not be known. */
const hasPartialFramework = ({ coverage }: Covered, fileIds: ReadonlySet<string>): boolean =>
	coverage.some(
		({ scope, capabilities: { framework } }) =>
			scope.kind === "file" && fileIds.has(scope.fileId) && framework.status === "partial",
	);

const changedIn = ({ files }: Pick<Held, "files">): Set<string> =>
	new Set(files.map(({ fileId }) => fileId));
const filesOf = ({ files, unchangedFiles }: Held): Set<string> =>
	new Set([...files, ...unchangedFiles].map(({ fileId }) => fileId));

/**
 * What to say under the dependencies of a place, or nothing when its list says it all. A place
 * with no file the review knows says nothing of its own, so there every file counts. A review holds
 * only the links its change touches, so the list of an unchanged file is never whole.
 *
 * @param fileIds The files in the place.
 * @param shown How many connections the place shows.
 */
export function dependenciesNote(
	manifest: Held,
	fileIds: ReadonlySet<string>,
	shown: number,
): string | undefined {
	const changed = changedIn(manifest);
	const isChangedOnly = [...fileIds].every((fileId) => changed.has(fileId));
	const held = fileIds.size === 0 ? filesOf(manifest) : fileIds;
	const analysis = analysisOf(manifest, held);
	if (shown > 0) {
		if (analysis !== "whole") {
			return "Some files weren't analyzed, so there may be more dependencies.";
		}
		return isChangedOnly ? undefined : "Only the dependencies this change touches are listed.";
	}
	if (analysis === "not-at-all") {
		return "Dependencies weren't analyzed.";
	}
	if (analysis === "in-part" || hasPartialFramework(manifest, held)) {
		return "Only part of this was analyzed, so there may be dependencies that aren't listed.";
	}
	if ((fileIds.size === 0 || !isChangedOnly) && isAtUnchangedLimit(manifest)) {
		return "No dependencies were found, but this review may hold only some of the links between unchanged files.";
	}
	// A file that wasn't analyzed may use this place, wherever it is.
	return unanalyzed(manifest).size > 0
		? "No dependencies that this change touches were found in the files that were analyzed."
		: "No dependencies that this change touches";
}

/**
 * What to say of the connections the map doesn't draw, or nothing when their list says it all.
 *
 * @param undrawn How many the list has, those with a hidden test file too.
 */
export function undrawnNote(manifest: Held, undrawn: number): string | undefined {
	if (unanalyzed(manifest).size > 0) {
		return undrawn === 0 && analysisOf(manifest, filesOf(manifest)) === "not-at-all"
			? "Dependencies weren't analyzed, so there may be connections the map doesn't show."
			: "Some files weren't analyzed, so there may be more connections.";
	}
	if (isAtUnchangedLimit(manifest)) {
		return "This review may hold only some of the links between unchanged files, so there may be more connections.";
	}
	return undrawn === 0 ? "Every connection this change touches is on the map." : undefined;
}

type Root = Extract<Coverage["scope"], { kind: "root" }>;

/** How far the analysis of one file got. */
type Reach = "parsed" | "partly parsed" | "file-only";

/** The folder of a project root, with nothing for the repository itself. */
const folderOf = ({ path }: Root): string => (path === "." ? "" : path.replace(/\/$/, ""));

/** The record of the deepest project root that holds a path. */
function rootOf({ coverage }: Covered, path: string): Coverage | undefined {
	let found: { record: Coverage; folder: string } | undefined;
	for (const record of coverage) {
		if (record.scope.kind !== "root") {
			continue;
		}
		const folder = folderOf(record.scope);
		const isHolding = folder === "" || path === folder || path.startsWith(`${folder}/`);
		if (isHolding && (found === undefined || folder.length > found.folder.length)) {
			found = { record, folder };
		}
	}
	return found?.record;
}

/** How far a record says the analysis got. A file that nothing links is known by its name alone. */
function reachOf(record: Coverage | undefined): Reach {
	if (record === undefined || record.capabilities.semantics.status === "unavailable") {
		return "file-only";
	}
	return record.capabilities.syntax.status === "partial" ? "partly parsed" : "parsed";
}

/** How many references on the head, in some files, lead to nothing the analysis found. */
function unresolvedIn({ edges }: Pick<Held, "edges">, fileIds: ReadonlySet<string>): number {
	return edges
		.filter(({ sourceFileId, target }) => target.kind === "unresolved" && fileIds.has(sourceFileId))
		.reduce((total, { sourceFileId, anchors }) => {
			// The others are in files that the reference goes through, like an API specification.
			const own = anchors.filter(({ fileId }) => fileId === sourceFileId);
			const sides = own.flatMap(({ target }) => (target.kind === "lines" ? [target.side] : []));
			return total + (sides.length === 0 ? 1 : sides.filter((side) => side === "new").length);
		}, 0);
}

/** The path of every file of a review, by its ID. */
const pathsIn = ({ files, unchangedFiles }: Held): Map<string, string> =>
	new Map([
		...files.map((file) => [file.fileId, pathOf(file)] as const),
		...unchangedFiles.map(({ fileId, path }) => [fileId, path] as const),
	]);

/** How far the analysis of each file got. One with no record of its own has its root's. */
function reaches(manifest: Held, fileIds: ReadonlySet<string>): Array<Reach> {
	const own = new Map(
		manifest.coverage.flatMap((record) =>
			record.scope.kind === "file" ? [[record.scope.fileId, record] as const] : [],
		),
	);
	const paths = pathsIn(manifest);
	return [...fileIds].map((fileId) =>
		reachOf(own.get(fileId) ?? rootOf(manifest, paths.get(fileId) ?? "")),
	);
}

const referencesText = (count: number): string | false =>
	count > 0 && counted(count, "unresolved reference");

/** How much of some changed files was analyzed, in one line. The files add up, and a zero is left out. */
export function coverageLine(
	manifest: Held,
	fileIds: ReadonlySet<string> = changedIn(manifest),
): string {
	const reached = reaches(manifest, fileIds);
	const states = (["parsed", "partly parsed", "file-only"] as const).map((reach) => {
		const count = reached.filter((it) => it === reach).length;
		return count > 0 && `${count} ${reach}`;
	});
	return [
		counted(fileIds.size, "changed file"),
		...states,
		referencesText(unresolvedIn(manifest, fileIds)),
	]
		.filter(Boolean)
		.join(" · ");
}

/** How far the analysis of one file got, in one line. */
export function fileCoverage(manifest: Held, fileId: string): string {
	const held = new Set([fileId]);
	const [reach = "file-only"] = reaches(manifest, held);
	const state = `${reach[0]?.toUpperCase()}${reach.slice(1)}`;
	return [state, referencesText(unresolvedIn(manifest, held))].filter(Boolean).join(" · ");
}

/** How much of one project root's changed files was analyzed. */
export interface RootCoverage {
	name: string;
	line: string;
	/** Why the root wasn't analyzed whole, its unchanged files included. */
	reason?: string;
}

/** The project roots that have a changed file, and the changed files that no root holds. */
export function rootCoverages(manifest: Held): Array<RootCoverage> {
	const held = new Map<Coverage | undefined, Set<string>>();
	for (const file of manifest.files) {
		const root = rootOf(manifest, pathOf(file));
		held.set(root, (held.get(root) ?? new Set()).add(file.fileId));
	}
	return [...held]
		.map(([record, fileIds]): RootCoverage => {
			const line = coverageLine(manifest, fileIds);
			if (record?.scope.kind !== "root") {
				return { name: "No known project root", line };
			}
			const { semantics } = record.capabilities;
			return {
				name: folderOf(record.scope) || "The repository's own root",
				line,
				...(semantics.status !== "available" && {
					reason: `${words[semantics.status]} ${semantics.reason}`,
				}),
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name, "en"));
}

/** What to say when the systems and subsystems come from the folders, or nothing otherwise. */
export function guessedOwners({
	ownership,
}: Pick<SnapshotManifest, "ownership">): string | undefined {
	if (ownership?.head.source !== "directories") {
		return undefined;
	}
	const guess =
		"The systems and subsystems are a guess from the folders, since this revision has no usable codespace.json.";
	return [guess, ownership.head.problem].filter(Boolean).join(" ");
}
