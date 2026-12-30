import { expect, test } from "vitest";

import { examples, without, withValue } from "./test-support";
import { validate } from "./validate";

const lines = examples.anchor;
const digest = `sha256:${"7".repeat(64)}`;

const missing = (field: string) => ({
	ok: false,
	issues: expect.arrayContaining([
		expect.objectContaining({ message: `must have required property '${field}'` }),
	]),
});

test("anchor rejects a line range with no blob and no context digest", () => {
	const byLineNumberAlone = without(without(lines, "blob"), "target.contextDigest");
	expect(validate("anchor", byLineNumberAlone)).toEqual(missing("blob"));
	expect(validate("anchor", without(lines, "blob"))).toEqual(missing("blob"));
	expect(validate("anchor", without(lines, "target.contextDigest"))).toEqual(
		missing("contextDigest"),
	);
});

test("anchor accepts a deleted line", () => {
	const target = { kind: "lines", side: "old", startLine: 12, endLine: 12, contextDigest: digest };
	expect(validate("anchor", { ...lines, target }).ok).toBe(true);
});

test("anchor accepts a file comment", () => {
	expect(validate("anchor", { ...lines, target: { kind: "file" } }).ok).toBe(true);
});

test("anchor accepts obsolete evidence", () => {
	// Obsolete evidence keeps the blob it was recorded on.
	expect(validate("anchor", { ...lines, state: "obsolete" }).ok).toBe(true);
	expect(validate("anchor", without({ ...lines, state: "obsolete" }, "blob"))).toEqual(
		missing("blob"),
	);
});

test("anchor rejects a target of a kind it doesn't know", () => {
	expect(validate("anchor", withValue(lines, "target.kind", "symbol")).ok).toBe(false);
});
