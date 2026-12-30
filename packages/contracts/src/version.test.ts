import { expect, test } from "vitest";

import diagnostics from "../examples/incompatible-version.json" with { type: "json" };
import version from "../schemas/version.json" with { type: "json" };
import { SCHEMA_VERSION } from "./generated";
import { examples, without } from "./test-support";
import {
	IncompatibleSchemaVersionError,
	InvalidDocumentError,
	readSnapshotManifest,
} from "./validate";

const manifest = examples["snapshot-manifest"];

/** What reading a document throws. */
function thrownBy(document: unknown): Error {
	try {
		readSnapshotManifest(document);
	} catch (error) {
		if (error instanceof Error) {
			return error;
		}
		throw error;
	}
	throw new Error("readSnapshotManifest returned a manifest.");
}

test("the generated version is the one in schemas/version.json", () => {
	expect(SCHEMA_VERSION).toBe(version.version);
	expect(manifest.schemaVersion).toBe(SCHEMA_VERSION);
});

test("a snapshot manifest of this version is returned as it is", () => {
	expect(readSnapshotManifest(manifest)).toBe(manifest);
});

test("a later minor version with a field this version doesn't know is read", () => {
	const later = { ...manifest, schemaVersion: "1.7.3", addedLater: [] };
	expect(readSnapshotManifest(later)).toBe(later);
});

test.each(Object.entries(diagnostics))(
	"snapshot manifest rejects an incompatible major version: %s",
	(_, { schemaVersion, message }) => {
		const error = thrownBy({ ...manifest, schemaVersion });
		expect(error).toBeInstanceOf(IncompatibleSchemaVersionError);
		expect(error).toMatchObject({ message, found: schemaVersion, supported: SCHEMA_VERSION });
	},
);

test("the version check comes before validation", () => {
	// Nothing but the version is valid here, and the diagnostic is still the version's.
	expect(thrownBy({ schemaVersion: "2.0.0" })).toBeInstanceOf(IncompatibleSchemaVersionError);
	expect(thrownBy({ schemaVersion: "12.0.0" })).toHaveProperty(
		"message",
		expect.stringContaining("Update Mergemap to open it."),
	);
	expect(thrownBy({ schemaVersion: "0.0.1" })).toHaveProperty(
		"message",
		expect.stringContaining("Run the analysis again"),
	);
	expect(thrownBy({ schemaVersion: `${"9".repeat(400)}.0.0` })).toHaveProperty(
		"message",
		expect.stringContaining("Update Mergemap to open it."),
	);
});

test("a manifest with no readable version is invalid, not incompatible", () => {
	for (const document of [
		without(manifest, "schemaVersion"),
		{ ...manifest, schemaVersion: 2 },
		{ ...manifest, schemaVersion: "2" },
		{ ...manifest, schemaVersion: "two" },
		{ ...manifest, schemaVersion: "2.x.0" },
		{ ...manifest, schemaVersion: "2.0.0-beta" },
		{ ...manifest, schemaVersion: "-2.0.0" },
		{ ...manifest, schemaVersion: " 2.0.0" },
		{ ...manifest, schemaVersion: "2.0.0\n" },
		{ ...manifest, schemaVersion: "2.0.0.0" },
		{ ...manifest, schemaVersion: ["2.0.0"] },
		null,
		"2.0.0",
		[],
	]) {
		const error = thrownBy(document);
		expect(error).toBeInstanceOf(InvalidDocumentError);
		expect(error).toHaveProperty("issues.0.message", expect.any(String));
	}
});

test("an invalid manifest of this version says what is wrong and where", () => {
	const error = thrownBy(without(manifest, "comparison.head"));
	expect(error).toBeInstanceOf(InvalidDocumentError);
	expect(error).toMatchObject({
		message:
			"This isn't a valid snapshot-manifest: /comparison must have required property 'head'.",
		issues: [{ path: "/comparison", message: "must have required property 'head'" }],
	});
});

test("a version with leading zeros is read as its number", () => {
	expect(thrownBy({ ...manifest, schemaVersion: "02.0.0" })).toBeInstanceOf(
		IncompatibleSchemaVersionError,
	);
	expect(readSnapshotManifest({ ...manifest, schemaVersion: "01.0.0" })).toBeDefined();
});

test("a major version is compared as a number, whatever its length", () => {
	const older = new IncompatibleSchemaVersionError("9.0.0", "10.2.0");
	expect(older.message).toBe(
		"This snapshot uses contract version 9.0.0, and this Mergemap reads version 10.x. Run the analysis again to write a snapshot this version can read.",
	);
	expect(new IncompatibleSchemaVersionError("11.0.0", "10.2.0").message).toContain(
		"Update Mergemap to open it.",
	);
});
