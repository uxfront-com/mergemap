import { expect, test } from "vitest";

import { examples, removedSection, unavailablePatch } from "./test-support";
import { validate } from "./validate";
import type { RecordName } from "./validate";

const records = [
	...Object.entries(examples),
	["behavior-change", removedSection],
	["file-patch", unavailablePatch],
] as Array<[RecordName, unknown]>;

test.each(records)("%s example is valid", (record, example) => {
	expect(validate(record, example)).toEqual({ ok: true, value: example });
});

// A reader on 2.0 accepts a document from 2.1, which may add an optional field.
test.each(records)("%s accepts a field this version doesn't know", (record, example) => {
	expect(validate(record, { ...(example as object), addedLater: 1 }).ok).toBe(true);
});
