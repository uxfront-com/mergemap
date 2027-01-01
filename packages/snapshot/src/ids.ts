import { createHash } from "node:crypto";

import type { BehaviorEntity, Comparison, Producer } from "@mergemap/contracts";

/**
 * Goes up when the rules for owners, renames or assembly give another result for the same input,
 * so an old snapshot and a new one never share an ID.
 */
const RULES_VERSION = 6;

/** 128 bits, which no two inputs share by chance. */
const ID_DIGITS = 32;

const digest = (text: string): string =>
	createHash("sha256").update(text).digest("hex").slice(0, ID_DIGITS);

/** The ID of the file at a path: the head's path, or the base's for a removed file. */
export const fileIdOf = (path: string): string => `file_${digest(path)}`;

/** The ID of the change of an owner's section, the same in every comparison and every clone. */
export const behaviorChangeIdOf = ({ kind, id }: BehaviorEntity, sectionId: string): string =>
	`bc_${digest(JSON.stringify([kind, id, sectionId]))}`;

/**
 * The ID of a citation that the head broke, the same in every comparison and every clone. The lines
 * a name leads to aren't a part of it, so the finding is the same one wherever they move.
 *
 * @param place What the section cites, as one text for every way to write it.
 */
export const evidenceIdOf = (
	{ kind, id }: BehaviorEntity,
	sectionId: string,
	place: string,
): string => `ev_${digest(JSON.stringify(["broken-citation", kind, id, sectionId, place]))}`;

/** What the ownership was read from: the blob ID of each side's `codespace.json`, or null. */
export const configurationVersionOf = (base: string | null, head: string | null): string =>
	`cfg_${digest(JSON.stringify([RULES_VERSION, base, head]))}`;

/** The same for every engine and target branch, so a reviewer's marks outlive both. */
export const comparisonIdOf = (
	repositoryId: string,
	{ base, head }: Pick<Comparison, "base" | "head">,
): string => `cmp_${digest(JSON.stringify([repositoryId, base, head]))}`;

/** Made from the whole comparison record and the version of each analyzer. */
export function snapshotIdOf(comparison: Comparison, analyzers: Array<Producer>): string {
	const { id, repositoryId, targetTip, base, head, method, permissions } = comparison;
	const { engineVersion, configurationVersion, schemaVersion } = comparison;
	return `snap_${digest(
		JSON.stringify([
			[id, repositoryId, targetTip, base, head, method, permissions.base, permissions.head],
			[engineVersion, configurationVersion, schemaVersion],
			analyzers.map((analyzer) => [analyzer.id, analyzer.version]),
		]),
	)}`;
}
