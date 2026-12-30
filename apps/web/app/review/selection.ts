import type {
	Anchor,
	FileChange,
	Pattern,
	ReviewPath,
	SnapshotManifest,
} from "@mergemap/contracts";

import { lineName, missing } from "./address";
import type { Address, FileLine, Problem, Scope, View } from "./address";
import type { Review } from "./provider";

/** A file of the review, changed or not, under the path it's listed by. */
export interface SelectedFile {
	fileId: string;
	path: string;
	ownerIds: Array<string>;
}

/** A system or a subsystem of the review. */
export interface Area {
	kind: "system" | "subsystem";
	id: string;
	name: string;
}

/** What an address selects, as the review's own records. */
export interface Selected {
	area?: Area;
	file?: SelectedFile;
	line?: FileLine;
	scope: Scope;
	view: View;
	path?: ReviewPath;
	pattern?: Pattern;
	/** A record of the review. Only one with a place in the open file has a target. */
	anchor?: { id: string; about: string; target?: Anchor["target"] };
}

/** An address resolved in its review. */
export interface Resolution {
	selected: Selected;
	/** The address with its comparison and its anchor's file filled in, and only IDs that exist. */
	address: Address;
	problems: Array<Problem>;
}

/** The path a changed file goes by: its new one, or its old one when it was removed. */
export const pathOf = ({ newPath, oldPath, fileId }: FileChange): string =>
	newPath ?? oldPath ?? fileId;

/** A file of the snapshot by its ID, changed or not. */
export function findFile(manifest: SnapshotManifest, fileId: string): SelectedFile | undefined {
	const changed = manifest.files.find((file) => file.fileId === fileId);
	if (changed !== undefined) {
		return { fileId, path: pathOf(changed), ownerIds: changed.ownerIds };
	}
	return manifest.unchangedFiles.find((file) => file.fileId === fileId);
}

/** A system or a subsystem by its ID. An ID in both kinds means the system. */
export function findArea({ systems, subsystems }: SnapshotManifest, id: string): Area | undefined {
	const system = systems.find((candidate) => candidate.id === id);
	const found = system ?? subsystems.find((candidate) => candidate.id === id);
	return found && { kind: system ? "system" : "subsystem", id, name: found.name };
}

/** Why a file has no such line, for a line that needs a side the change doesn't have. */
function lineProblem(
	manifest: SnapshotManifest,
	fileId: string | undefined,
	line: FileLine,
): string | undefined {
	if (fileId === undefined) {
		return `The line “${lineName(line)}” needs a file.`;
	}
	const changed = manifest.files.find((file) => file.fileId === fileId);
	return changed?.[`${line.side}Path`] === null
		? `The file “${fileId}” has no ${line.side} side, so it has no line “${lineName(line)}”.`
		: undefined;
}

/** What a file's behavior is read for at a scope: the file, or an owner of it. */
export interface ScopeEntity {
	kind: Scope;
	id: string;
	name: string;
}

/** The entities of a file at a scope. An owner the manifest doesn't define goes by its ID. */
export function entitiesAt(
	manifest: SnapshotManifest,
	file: SelectedFile,
	scope: Scope,
): Array<ScopeEntity> {
	if (scope === "file") {
		return [{ kind: scope, id: file.fileId, name: file.path }];
	}
	const owners = file.ownerIds.map(
		(id) => manifest.subsystems.find((subsystem) => subsystem.id === id) ?? { id, name: id },
	);
	if (scope === "subsystem") {
		return owners.map(({ id, name }) => ({ kind: scope, id, name }));
	}
	const systemIds = new Set(
		owners.map((owner) => ("systemId" in owner ? owner.systemId : owner.id)),
	);
	return [...systemIds].map((id) => ({
		kind: scope,
		id,
		name: manifest.systems.find((system) => system.id === id)?.name ?? id,
	}));
}

/** An evidence or a behavior change record by its ID. An ID in both kinds means the evidence. */
function findRecord({ evidence, behaviorChanges }: Review, id: string) {
	const found = evidence.find((record) => record.id === id);
	if (found !== undefined) {
		return { about: found.summary, anchors: found.anchors };
	}
	const change = behaviorChanges.find((record) => record.id === id);
	return change === undefined
		? undefined
		: {
				about: change.proposedText ?? change.baseText ?? change.sectionId,
				anchors: change.anchors,
			};
}

/**
 * Finds what an address selects in the review it opened. An ID that leads nowhere is a problem and
 * selects nothing, and nothing else is selected in its place.
 *
 * Review changes opens a record at its line, so its anchor has to be on the open comparison. Every
 * other tab only names the record, whatever comparison is open.
 */
export function resolveSelection(
	review: Review,
	{ reviewId, tab, selection }: Address,
): Resolution {
	const { manifest } = review;
	const problems: Array<Problem> = [];

	/** The record an ID names, or a problem. */
	const found = <T>(
		part: Problem["part"],
		id: string | undefined,
		find: (id: string) => T | undefined,
	): T | undefined => {
		const record = id === undefined ? undefined : find(id);
		if (id !== undefined && record === undefined) {
			problems.push({ part, message: missing(part, id) });
		}
		return record;
	};

	const { fileId, anchorId } = selection;
	const comparisonId = manifest.comparison.id;
	const area = found("area", selection.areaId, (id) => findArea(manifest, id));
	let file = found("file", fileId, (id) => findFile(manifest, id));
	const path = found("path", selection.pathId, (id) => review.paths.find((p) => p.id === id));
	const pattern = found("pattern", selection.patternId, (id) =>
		review.patterns.find((p) => p.id === id),
	);
	const record = found("anchor", anchorId, (id) => findRecord(review, id));

	let anchor: Selected["anchor"];
	if (anchorId !== undefined && record !== undefined) {
		const here = record.anchors.filter((candidate) => candidate.comparisonId === comparisonId);
		const at = here.find((candidate) => fileId === undefined || candidate.fileId === fileId);
		const anchored = at === undefined ? undefined : findFile(manifest, at.fileId);
		if (at !== undefined && anchored !== undefined) {
			file = anchored;
			anchor = { id: anchorId, about: record.about, target: at.target };
		} else if (tab !== "review-changes") {
			anchor = { id: anchorId, about: record.about };
		} else if (here.length === 0 && record.anchors.length > 0) {
			problems.push({
				part: "anchor",
				message: `The anchor “${anchorId}” is on the whole pull request, and not on this commit.`,
			});
		} else if (fileId === undefined || file !== undefined) {
			const place = file === undefined ? "this review" : `the file “${file.fileId}”`;
			problems.push({
				part: "anchor",
				message: `The anchor “${anchorId}” has no line in ${place}.`,
			});
		}
	}

	let line = file === undefined ? undefined : selection.line;
	// An unknown file is a problem already, and says enough about its line.
	if (selection.line !== undefined && (file !== undefined || fileId === undefined)) {
		const message = lineProblem(manifest, file?.fileId, selection.line);
		if (message !== undefined) {
			problems.push({ part: "line", message });
			line = undefined;
		}
	}

	return {
		selected: {
			area,
			file,
			line,
			scope: selection.scope,
			view: selection.view,
			path,
			pattern,
			anchor,
		},
		address: {
			reviewId,
			tab,
			selection: {
				comparisonId,
				areaId: area?.id,
				fileId: file?.fileId,
				line,
				scope: selection.scope,
				view: selection.view,
				pathId: path?.id,
				patternId: pattern?.id,
				anchorId: anchor?.id,
			},
		},
		problems,
	};
}
