import { expect, test } from "vitest";

import examples from "../examples/incompatible-version.json" with { type: "json" };
import {
	IncompatibleSchemaVersionError,
	InvalidDocumentError,
	PROTOCOL_VERSION,
	readSnapshotManifest,
	SCHEMA_VERSION,
	schemas,
	validate,
} from "./index";

test("the package exports the versions, the validator and its two errors", () => {
	expect(SCHEMA_VERSION).toBe("4.0.0");
	expect(PROTOCOL_VERSION).toBe(1);
	expect(validate("anchor", {}).ok).toBe(false);
	expect(() => readSnapshotManifest({})).toThrow(InvalidDocumentError);
	expect(() => readSnapshotManifest(examples.newer)).toThrow(IncompatibleSchemaVersionError);
});

test("the package exports every schema file, each with its file name as its $id", () => {
	expect(new Set(schemas.map((schema) => schema.$id))).toEqual(
		new Set([
			"analyzer-message.schema.json",
			"anchor.schema.json",
			"api-error.schema.json",
			"behavior-change.schema.json",
			"check-run.schema.json",
			"codespace.schema.json",
			"commit.schema.json",
			"common.schema.json",
			"comparison.schema.json",
			"coverage.schema.json",
			"file-change.schema.json",
			"file-patch.schema.json",
			"pattern.schema.json",
			"pull-request.schema.json",
			"review-event-request.schema.json",
			"review-event.schema.json",
			"review-mark.schema.json",
			"review-path.schema.json",
			"snapshot-manifest.schema.json",
		]),
	);
});
