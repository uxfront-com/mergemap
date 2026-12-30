import { expect, test } from "vitest";

import { references } from "./schemas";
import { examples, withValue } from "./test-support";
import { validate } from "./validate";
import type { RecordName } from "./validate";

const records = Object.keys(references) as Array<RecordName>;

test.each(records)(
	"%s returns issues for a document of the wrong type, and never throws",
	(record) => {
		for (const document of [undefined, null, 7, "", "anchor", [], [[]], () => {}, Symbol("x")]) {
			const result = validate(record, document);
			expect(result.ok).toBe(false);
			expect(result).toHaveProperty("issues.0.message", expect.any(String));
		}
	},
);

test("an issue names where the value is, as a JSON pointer", () => {
	expect(
		validate("review-path", withValue(examples["review-path"], "stops.0.anchor.blob", "x")),
	).toEqual({
		ok: false,
		issues: [
			{ path: "/stops/0/anchor/blob", message: expect.stringContaining("must match pattern") },
		],
	});
	expect(validate("anchor", {})).toEqual({
		ok: false,
		issues: [{ path: "", message: "must have required property 'comparisonId'" }],
	});
});

test("validating changes neither the document nor the next result", () => {
	const document = structuredClone(examples.anchor);
	expect(validate("anchor", {}).ok).toBe(false);
	expect(validate("anchor", document)).toEqual({ ok: true, value: examples.anchor });
	expect(validate("anchor", document).ok && validate("anchor", document).ok).toBe(true);
});

test("a manifest of 20,000 files validates", () => {
	const [file] = examples["snapshot-manifest"].files;
	const files = Array.from({ length: 20_000 }, (_, index) => ({
		...file,
		fileId: `file_${index}`,
	}));
	expect(validate("snapshot-manifest", { ...examples["snapshot-manifest"], files }).ok).toBe(true);
	expect(
		validate("snapshot-manifest", { ...examples["snapshot-manifest"], files: [...files, {}] }).ok,
	).toBe(false);
});

test("a record name the contract doesn't have throws, since no document could be valid", () => {
	for (const name of ["review", "toString", "__proto__", ""]) {
		// @ts-expect-error The types refuse the name. A caller in JavaScript can still pass it.
		expect(() => validate(name, {})).toThrow(`The contract has no record named ${name}.`);
	}
});
