import { expect, test } from "vitest";

import diagnostics from "../examples/incompatible-version.json" with { type: "json" };
import version from "../schemas/version.json" with { type: "json" };
import { PROTOCOL_VERSION, SCHEMA_VERSION } from "./generated";
import { examples, without } from "./test-support";
import {
	IncompatibleSchemaVersionError,
	InvalidDocumentError,
	isLater,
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

test("the generated versions are the ones in schemas/version.json", () => {
	expect(SCHEMA_VERSION).toBe(version.version);
	expect(PROTOCOL_VERSION).toBe(version.protocol);
	expect(manifest.schemaVersion).toBe(SCHEMA_VERSION);
});

test("a snapshot manifest of this version is returned as it is", () => {
	expect(readSnapshotManifest(manifest)).toBe(manifest);
});

test("a later minor version with a field this version doesn't know is read", () => {
	const later = { ...manifest, schemaVersion: "5.7.3", addedLater: [] };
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
	expect(thrownBy({ schemaVersion: "6.0.0" })).toBeInstanceOf(IncompatibleSchemaVersionError);
	expect(thrownBy({ schemaVersion: "13.0.0" })).toHaveProperty(
		"message",
		expect.stringContaining("Update Mergemap to open it."),
	);
	expect(thrownBy({ schemaVersion: "1.0.0" })).toHaveProperty(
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
		{ ...manifest, schemaVersion: 5 },
		{ ...manifest, schemaVersion: "5" },
		{ ...manifest, schemaVersion: "two" },
		{ ...manifest, schemaVersion: "5.x.0" },
		{ ...manifest, schemaVersion: "5.0.0-beta" },
		{ ...manifest, schemaVersion: "-5.0.0" },
		{ ...manifest, schemaVersion: " 5.0.0" },
		{ ...manifest, schemaVersion: "5.0.0\n" },
		{ ...manifest, schemaVersion: "5.0.0.0" },
		{ ...manifest, schemaVersion: ["5.0.0"] },
		null,
		"5.0.0",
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
	expect(thrownBy({ ...manifest, schemaVersion: "06.0.0" })).toBeInstanceOf(
		IncompatibleSchemaVersionError,
	);
	expect(readSnapshotManifest({ ...manifest, schemaVersion: "05.0.0" })).toBeDefined();
});

test("a major version is compared as a number, whatever its length", () => {
	expect(isLater("11", "10")).toBe(true);
	expect(isLater("100", "99")).toBe(true);
	expect(isLater("9", "10")).toBe(false);
	expect(isLater("10", "10")).toBe(false);
});
