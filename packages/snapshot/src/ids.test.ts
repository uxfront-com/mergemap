import type { Comparison } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { snapshotIdOf } from "./ids";

const comparison: Comparison = {
	id: "cmp_1",
	repositoryId: "repo_1",
	targetTip: "a".repeat(40),
	base: "b".repeat(40),
	head: "c".repeat(40),
	method: "merge-base",
	permissions: { base: "full", head: "full" },
	engineVersion: "0.0.0+1",
	configurationVersion: "cfg_1",
	schemaVersion: "3.2.0",
};
const engine = { id: "mergemap-engine", version: "0.0.0+1" };

/** Another value for each field, so a new field of a comparison fails the type check here. */
const others: { [Field in keyof Comparison]: Comparison[Field] } = {
	id: "cmp_2",
	repositoryId: "repo_2",
	targetTip: "d".repeat(40),
	base: "d".repeat(40),
	head: "d".repeat(40),
	method: "explicit",
	permissions: { base: "metadata", head: "full" },
	engineVersion: "0.0.0+2",
	configurationVersion: "cfg_2",
	schemaVersion: "3.3.0",
};

test("every field of the comparison and every analyzer decides the snapshot's ID", () => {
	const ids = [
		snapshotIdOf(comparison, [engine]),
		...Object.entries(others).map(([field, value]) =>
			snapshotIdOf({ ...comparison, [field]: value }, [engine]),
		),
		snapshotIdOf({ ...comparison, permissions: { base: "full", head: "metadata" } }, [engine]),
		snapshotIdOf(comparison, [{ ...engine, id: "other" }]),
		snapshotIdOf(comparison, [{ ...engine, version: "0.0.0+2" }]),
		snapshotIdOf(comparison, [engine, engine]),
	];

	expect(new Set(ids).size).toBe(ids.length);
	expect(ids).toHaveLength(15);
	expect(snapshotIdOf({ ...comparison }, [{ ...engine }])).toBe(ids[0]);
});
