import type { Pattern, ReviewPath, SnapshotManifest } from "@mergemap/contracts";
import { InconsistentTopologyError, resolveOwnership } from "@mergemap/graph";
import type { FileOwnership, OwnedFile } from "@mergemap/graph";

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
	const filesOf = (isIn: (file: FileOwnership) => boolean) =>
		ownership.filter(isIn).map(({ fileId }) => fileId);
	const systems = manifest.systems.map((system): TreeGroup => {
		const groups = manifest.subsystems
			.filter(({ systemId }) => systemId === system.id)
			.map(({ id, name }): TreeGroup => ({
				kind: "subsystem",
				id,
				name,
				fileIds: filesOf(
					({ state, subsystemIds }) => state === "single" && subsystemIds.includes(id),
				),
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
		fileIds: filesOf(({ state }) => state === kind),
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

/** One row of Tree, in the order it shows. */
export type TreeRow =
	| { key: string; level: number; group: TreeGroup; isOpen: boolean }
	| { key: string; level: number; fileId: string };

/** The rows that show, without what's inside a closed group. */
export function treeRows(
	tree: Array<TreeGroup>,
	isClosed: (key: string) => boolean,
	level = 1,
): Array<TreeRow> {
	return tree.flatMap((group): Array<TreeRow> => {
		const key = `${group.kind} ${group.id}`;
		const row = { key, level, group, isOpen: !isClosed(key) };
		if (!row.isOpen) {
			return [row];
		}
		const inside =
			group.groups.length > 0
				? treeRows(group.groups, isClosed, level + 1)
				: group.fileIds.map((fileId) => ({ key: `file ${fileId}`, level: level + 1, fileId }));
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

/** Whether a path is a test's, which only its name says: the contract has no field for it. */
export function isTestPath(path: string): boolean {
	return /(?:^|\/)(?:tests?|specs?|__tests__|e2e)\/|(?:^|\/)test_[^/]+$|[._-](?:test|spec)\.[^/.]+$/i.test(
		path,
	);
}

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
 * Every changed file once, in the order a view lists them. What Plan or Patterns doesn't list
 * comes after, in Tree's order, so going from file to file reaches them all.
 */
export function orderOf(
	view: View,
	review: BehaviorSource & { paths: Array<ReviewPath>; patterns: Array<Pattern> },
): Array<string> {
	const listed = {
		plan: () => review.paths.flatMap(filesOfPath),
		patterns: () => review.patterns.flatMap(filesOfPattern),
		tree: () => [],
	}[view]();
	const changed = treeOf(review.manifest).flatMap(({ fileIds }) => fileIds);
	const isChanged = new Set(changed);
	return [...new Set([...listed.filter((fileId) => isChanged.has(fileId)), ...changed])];
}

/** The next file with no mark, from a file on and around to the start. */
export function nextUnreviewed(
	order: Array<string>,
	marked: ReadonlySet<string>,
	from: string | undefined,
): string | undefined {
	const start = from === undefined ? 0 : order.indexOf(from) + 1;
	return [...order.slice(start), ...order.slice(0, start)].find(
		(fileId) => fileId !== from && !marked.has(fileId),
	);
}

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
