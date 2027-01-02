import type { Pattern, ReviewPath, SnapshotManifest } from "@mergemap/contracts";
import { byCodePoint, InconsistentTopologyError, resolveOwnership } from "@mergemap/graph";
import type { FileOwnership, OwnedFile } from "@mergemap/graph";
import { isTestPath } from "@mergemap/review";

import type { View } from "./address";
import { behaviorAround } from "./behavior";
import type { BehaviorSource } from "./behavior";
import { entitiesAt, pathOf } from "./selection";

/** A group of Tree: a system, a subsystem, or the files with no single owner. */
export interface TreeGroup {
	kind: "system" | "subsystem" | "several" | "none";
	id: string;
	name: string;
	/** Every file in it, in the groups inside it too. */
	fileIds: Array<string>;
	groups: Array<TreeGroup>;
}

/** The owners as the graph resolves them. When they contradict each other, no file has one. */
export function ownershipOf({
	systems,
	subsystems,
	files,
}: Pick<SnapshotManifest, "systems" | "subsystems"> & {
	files: Array<OwnedFile>;
}): Array<FileOwnership> {
	try {
		return resolveOwnership({ systems, subsystems, files }).files;
	} catch (error) {
		if (!(error instanceof InconsistentTopologyError)) {
			throw error;
		}
		return files.map(({ fileId }) => ({
			fileId,
			subsystemIds: [],
			systemIds: [],
			state: "none",
		}));
	}
}

/** Every changed file once, under its system and its subsystem. A group with no file is left out. */
export function treeOf(manifest: SnapshotManifest): Array<TreeGroup> {
	const ownership = ownershipOf(manifest);
	/** The files of each subsystem that is their one owner, and of each group with no such owner. */
	const filesOf = new Map<string, Array<string>>();
	for (const { fileId, state, subsystemIds } of ownership) {
		const groups = state === "single" ? subsystemIds.map((id) => `subsystem ${id}`) : [state];
		for (const group of groups) {
			const files = filesOf.get(group) ?? [];
			files.push(fileId);
			filesOf.set(group, files);
		}
	}
	const systems = manifest.systems.map((system): TreeGroup => {
		const groups = manifest.subsystems
			.filter(({ systemId }) => systemId === system.id)
			.map(({ id, name }): TreeGroup => ({
				kind: "subsystem",
				id,
				name,
				fileIds: filesOf.get(`subsystem ${id}`) ?? [],
				groups: [],
			}));
		return {
			kind: "system",
			id: system.id,
			name: system.name,
			fileIds: groups.flatMap(({ fileIds }) => fileIds),
			groups,
		};
	});
	const others = [
		{ kind: "several", name: "Several owners" } as const,
		{ kind: "none", name: "No owner" } as const,
	].map(({ kind, name }): TreeGroup => ({
		kind,
		id: kind,
		name,
		fileIds: filesOf.get(kind) ?? [],
		groups: [],
	}));
	return pruneTree([...systems, ...others], () => true);
}

/** The tree with only the files to keep, and the groups that still hold one. */
export function pruneTree(
	tree: Array<TreeGroup>,
	isKept: (fileId: string) => boolean,
): Array<TreeGroup> {
	return tree.flatMap((group) => {
		const fileIds = group.fileIds.filter(isKept);
		return fileIds.length === 0
			? []
			: [{ ...group, fileIds, groups: pruneTree(group.groups, isKept) }];
	});
}

/**
 * The changed files no path has a step for, under the owners that Tree gives them: each subsystem,
 * then the files with several owners, then the ones with none. The order comes from the names
 * alone, so the same review gives the same list whatever order its records come in.
 */
export function fallbackOf({
	manifest,
	paths,
}: {
	manifest: SnapshotManifest;
	paths: Array<ReviewPath>;
}): Array<TreeGroup> {
	const covered = new Set(paths.flatMap(filesOfPath));
	const pathById = new Map(manifest.files.map((file) => [file.fileId, pathOf(file)]));
	const byPath = (a: string, b: string): number =>
		byCodePoint(pathById.get(a) ?? "", pathById.get(b) ?? "") || byCodePoint(a, b);

	const names = manifest.subsystems.map(({ name }) => name);
	const isShared = (name: string): boolean => names.indexOf(name) !== names.lastIndexOf(name);

	const left = pruneTree(treeOf(manifest), (fileId) => !covered.has(fileId));
	const subsystems = left
		.flatMap((system) => system.groups.map((group) => ({ system: system.name, group })))
		.sort(
			(a, b) =>
				byCodePoint(a.system, b.system) ||
				byCodePoint(a.group.name, b.group.name) ||
				byCodePoint(a.group.id, b.group.id),
		)
		.map(({ system, group }) =>
			isShared(group.name) ? { ...group, name: `${group.name}, ${system}` } : group,
		);
	const others = left.filter(({ kind }) => kind !== "system");
	return [...subsystems, ...others].map((group) => ({
		...group,
		fileIds: [...group.fileIds].sort(byPath),
	}));
}

/** One row of Tree, in the order it shows. */
export type TreeRow = {
	key: string;
	level: number;
	/** Its place among the rows with the same parent, from 1. */
	position: number;
	/** How many rows have that parent. */
	siblings: number;
} & ({ group: TreeGroup; isOpen: boolean } | { fileId: string });

/** The rows that show, without what's inside a closed group. */
export function treeRows(
	tree: Array<TreeGroup>,
	isClosed: (key: string) => boolean,
	level = 1,
): Array<TreeRow> {
	return tree.flatMap((group, index): Array<TreeRow> => {
		const key = `${group.kind} ${group.id}`;
		const place = { level, position: index + 1, siblings: tree.length };
		const row = { key, ...place, group, isOpen: !isClosed(key) };
		if (!row.isOpen) {
			return [row];
		}
		const inside =
			group.groups.length > 0
				? treeRows(group.groups, isClosed, level + 1)
				: group.fileIds.map((fileId, at, { length }) => ({
						key: `file ${fileId}`,
						level: level + 1,
						position: at + 1,
						siblings: length,
						fileId,
					}));
		return [row, ...inside];
	});
}

/** What narrows the navigator's lists. Every part that's on has to match. */
export interface Filter {
	text: string;
	unreviewed: boolean;
	tests: boolean;
}

export const noFilter = (): Filter => ({ text: "", unreviewed: false, tests: false });

export const isFiltering = ({ text, unreviewed, tests }: Filter): boolean =>
	text.trim() !== "" || unreviewed || tests;

/** What a search reads for each changed file: its path, its owners' names and all their behavior. */
export function searchTexts(source: BehaviorSource): Map<string, string> {
	const { manifest } = source;
	return new Map(
		manifest.files.map((changed) => {
			const { fileId, ownerIds } = changed;
			const file = { fileId, path: pathOf(changed), ownerIds };
			const names = (["system", "subsystem", "file"] as const).flatMap((scope) =>
				entitiesAt(manifest, file, scope).map(({ name }) => name),
			);
			const behavior = behaviorAround(source, file).flatMap(({ baseText, proposedText }) => [
				baseText ?? "",
				proposedText ?? "",
			]);
			return [fileId, [...names, ...behavior].join("\n").toLowerCase()];
		}),
	);
}

/** The changed files a filter keeps. */
export function filterFiles(
	files: SnapshotManifest["files"],
	texts: Map<string, string>,
	marked: ReadonlySet<string>,
	{ text, unreviewed, tests }: Filter,
): Set<string> {
	const wanted = text.trim().toLowerCase();
	return new Set(
		files
			.filter(
				(file) =>
					(texts.get(file.fileId) ?? "").includes(wanted) &&
					!(unreviewed && marked.has(file.fileId)) &&
					!(tests && !isTestPath(pathOf(file))),
			)
			.map(({ fileId }) => fileId),
	);
}

const filesOfPath = ({ stops }: ReviewPath): Array<string> => stops.map(({ fileId }) => fileId);
const filesOfPattern = ({ matches, exceptions }: Pattern): Array<string> =>
	[...matches, ...exceptions].map(({ fileId }) => fileId);

/**
 * Every changed file once, in the order a view lists them. What Patterns doesn't list comes after,
 * in Tree's order, so going from file to file reaches them all. Plan lists every one itself.
 *
 * @param pathId The chosen path, whose files Plan puts first.
 */
export function orderOf(
	view: View,
	review: BehaviorSource & { paths: Array<ReviewPath>; patterns: Array<Pattern> },
	pathId?: string,
): Array<string> {
	const listed = {
		plan: () => [
			...review.paths.filter(({ id }) => id === pathId).flatMap(filesOfPath),
			...review.paths.flatMap(filesOfPath),
			...fallbackOf(review).flatMap(({ fileIds }) => fileIds),
		],
		patterns: () => review.patterns.flatMap(filesOfPattern),
		tree: () => [],
	}[view]();
	const changed = treeOf(review.manifest).flatMap(({ fileIds }) => fileIds);
	const isChanged = new Set(changed);
	return [...new Set([...listed.filter((fileId) => isChanged.has(fileId)), ...changed])];
}

/**
 * The files with no mark, in the order they come after a file and around to the start.
 *
 * @param route The files of the open route, which all come before the others.
 */
export function upcoming(
	order: Array<string>,
	marked: ReadonlySet<string>,
	from: string | undefined,
	route: ReadonlySet<string> = new Set(),
): Array<string> {
	const start = from === undefined ? 0 : order.indexOf(from) + 1;
	const around = [...order.slice(start), ...order.slice(0, start)].filter(
		(fileId) => fileId !== from && !marked.has(fileId),
	);
	return [
		...around.filter((fileId) => route.has(fileId)),
		...around.filter((fileId) => !route.has(fileId)),
	];
}

/** The next file with no mark, from a file on and around to the start. */
export const nextUnreviewed = (...from: Parameters<typeof upcoming>): string | undefined =>
	upcoming(...from)[0];

/** The path and the pattern that hold a file, starting with the ones already open. */
export function contextOf(
	view: View,
	{ paths, patterns }: { paths: Array<ReviewPath>; patterns: Array<Pattern> },
	fileId: string,
	open: { pathId?: string; patternId?: string },
): { pathId?: string; patternId?: string } {
	const pick = <T extends { id: string }>(
		list: Array<T>,
		filesIn: (item: T) => Array<string>,
		openId: string | undefined,
	): string | undefined => {
		const holding = list.filter((item) => filesIn(item).includes(fileId));
		return (holding.find(({ id }) => id === openId) ?? holding[0])?.id ?? openId;
	};
	return {
		plan: () => ({ pathId: pick(paths, filesOfPath, open.pathId) }),
		patterns: () => ({ patternId: pick(patterns, filesOfPattern, open.patternId) }),
		tree: () => ({}),
	}[view]();
}
