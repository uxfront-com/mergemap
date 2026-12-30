import type { BehaviorChange, SnapshotManifest } from "@mergemap/contracts";

import { entitiesAt } from "./selection";
import type { ScopeEntity, SelectedFile } from "./selection";

/** What a review says about one file, subsystem or system, section by section. */
export interface BehaviorDocument extends ScopeEntity {
	/** Whether no section had a text before, so the whole document is new. */
	isNew: boolean;
	sections: Array<BehaviorChange>;
}

/** The changed behavior of a file at a scope. An owner with no change has no document. */
export function behaviorAt(
	{ manifest, behaviorChanges }: BehaviorSource,
	file: SelectedFile,
	scope: ScopeEntity["kind"],
): Array<BehaviorDocument> {
	return entitiesAt(manifest, file, scope).flatMap((entity) => {
		const sections = behaviorChanges.filter(
			({ entity: { kind, id } }) => kind === entity.kind && id === entity.id,
		);
		return sections.length === 0
			? []
			: [{ ...entity, isNew: sections.every(({ baseText }) => baseText === null), sections }];
	});
}

/** The part of a review its behavior is read from. */
export interface BehaviorSource {
	manifest: SnapshotManifest;
	behaviorChanges: Array<BehaviorChange>;
}

/** Every behavior change a reviewer of the file can read: its own, and those of its owners. */
export function behaviorAround(source: BehaviorSource, file: SelectedFile): Array<BehaviorChange> {
	return (["system", "subsystem", "file"] as const).flatMap((scope) =>
		behaviorAt(source, file, scope).flatMap(({ sections }) => sections),
	);
}
