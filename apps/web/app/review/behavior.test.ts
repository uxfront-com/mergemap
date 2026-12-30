import type { BehaviorChange } from "@mergemap/contracts";
import { expect, test } from "vitest";

import { behaviorAround, behaviorAt } from "./behavior";
import { madeUpReview } from "./test-support";

const change = (
	id: string,
	kind: BehaviorChange["entity"]["kind"],
	entityId: string,
	baseText: string | null,
	proposedText: string | null,
): BehaviorChange => ({
	id,
	entity: { kind, id: entityId },
	sectionId: id,
	baseText,
	proposedText,
	origin: "authored",
	evidenceIds: [],
	verification: "unverified",
	anchors: [],
});

const behaviorChanges = [
	change("system", "system", "sys_a", "  Two\n\nlines. ", "One <b>line</b>.\r\n"),
	change("first", "subsystem", "sub_1", null, "New."),
	change("second", "subsystem", "sub_1", "Old.", null),
	change("other", "subsystem", "sub_2", null, "Entirely new."),
	change("file", "file", "file_a", null, "A file."),
];
const at = (comparisonId: string) => ({ ...madeUpReview("review", comparisonId), behaviorChanges });
const fileA = { fileId: "file_a", path: "a.ts", ownerIds: ["sub_1"] };
const shared = { fileId: "file_shared", path: "s.ts", ownerIds: ["sub_3", "sub_2", "sub_1"] };

test("C6: every section gives back both texts exactly, and only a whole new document is new", () => {
	const [system] = behaviorAt(at("cmp_1"), fileA, "system");
	expect(system).toMatchObject({ name: "System A", isNew: false });
	expect(system?.sections).toEqual([behaviorChanges[0]]);

	const [one] = behaviorAt(at("cmp_1"), fileA, "subsystem");
	expect(one).toMatchObject({ name: "One", isNew: false });
	expect(one?.sections.map(({ baseText, proposedText }) => [baseText, proposedText])).toEqual([
		[null, "New."],
		["Old.", null],
	]);
	expect(behaviorAt(at("cmp_1"), fileA, "file")).toMatchObject([{ name: "a.ts", isNew: true }]);
});

test("C6: each owner has its own document, in the file's order, and one with no change has none", () => {
	expect(
		behaviorAt(at("cmp_1"), shared, "subsystem").map(({ name, isNew }) => [name, isNew]),
	).toEqual([
		["Two", true],
		["One", false],
	]);
	expect(behaviorAt(at("cmp_1"), shared, "file")).toEqual([]);
	expect(behaviorAt(at("cmp_1"), { ...fileA, ownerIds: [] }, "system")).toEqual([]);
});

test("C7: a scope's text is the same from each of its files, and in either comparison", () => {
	const sibling = { fileId: "file_b", path: "b.ts", ownerIds: ["sub_1"] };
	for (const scope of ["system", "subsystem"] as const) {
		const read = behaviorAt(at("cmp_1"), fileA, scope);
		expect(read).not.toEqual([]);
		expect(behaviorAt(at("cmp_1"), sibling, scope)).toEqual(read);
		expect(behaviorAt(at("cmp_2"), fileA, scope)).toEqual(read);
	}
	expect(behaviorAt(at("cmp_2"), fileA, "file")).toEqual(behaviorAt(at("cmp_1"), fileA, "file"));
});

test("what a mark saw is the behavior of the file and of all its owners", () => {
	expect(behaviorAround(at("cmp_1"), fileA).map(({ id }) => id)).toEqual([
		"system",
		"first",
		"second",
		"file",
	]);
});
