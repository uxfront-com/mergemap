import type { ValidateFunction } from "ajv";
import Ajv2020 from "ajv/dist/2020.js";

import { SCHEMA_VERSION } from "./generated";
import type { Records, SnapshotManifest } from "./generated";
import { references, schemas } from "./schemas";

/** A record `validate` can check: the contract's 16 records, and `evidence`. */
export type RecordName = keyof Records;

/** One reason a document isn't the record it was checked as. */
export interface Issue {
	/** A JSON pointer to the value, or an empty string for the document itself. */
	path: string;
	message: string;
}

export type Validation<T> = { ok: true; value: T } | { ok: false; issues: Array<Issue> };

// `uint32` tells the Rust generator which integer to use. Each schema's `minimum` and `maximum`
// hold the range here, so the format itself checks nothing.
const ajv = new Ajv2020({ strict: true, schemas, formats: { uint32: true } });

function validatorOf(record: RecordName): ValidateFunction {
	const validator = Object.hasOwn(references, record)
		? ajv.getSchema(references[record])
		: undefined;
	if (validator === undefined) {
		throw new Error(`The contract has no record named ${record}.`);
	}
	return validator;
}

/**
 * Checks a document against a record's schema, and never throws for a document.
 *
 * @example
 * const result = validate("anchor", JSON.parse(text));
 * if (result.ok) open(result.value);
 */
export function validate<N extends RecordName>(
	record: N,
	document: unknown,
): Validation<Records[N]> {
	const validator = validatorOf(record);
	if (validator(document)) {
		return { ok: true, value: document as Records[N] };
	}
	return {
		ok: false,
		issues: (validator.errors ?? []).map(({ instancePath, message }) => ({
			path: instancePath,
			message: message ?? "is invalid",
		})),
	};
}

/** The major version of a `schemaVersion`, or nothing when it isn't a version. */
function majorOf(version: unknown): string | undefined {
	return typeof version === "string" ? /^0*(\d+)\.\d+\.\d+$/.exec(version)?.[1] : undefined;
}

/**
 * Whether one major version, as its digits, is later than another. Exported for its test only,
 * since no snapshot reaches a major version of two digits while the contract's own has one.
 */
export function isLater(major: string, other: string): boolean {
	return major.length === other.length ? major > other : major.length > other.length;
}

const supportedMajor = majorOf(SCHEMA_VERSION) ?? "";

/** A snapshot written under another major version of the contract. Its message says what to do. */
export class IncompatibleSchemaVersionError extends Error {
	override readonly name = "IncompatibleSchemaVersionError";
	/** The version this package reads. */
	readonly supported = SCHEMA_VERSION;

	/** @param found The version the snapshot was written under. */
	constructor(readonly found: string) {
		const advice = isLater(majorOf(found) ?? found, supportedMajor)
			? "Update Mergemap to open it."
			: "Run the analysis again to write a snapshot this version can read.";
		super(
			`This snapshot uses contract version ${found}, and this Mergemap reads version ${supportedMajor}.x. ${advice}`,
		);
	}
}

/** A document that isn't the record it was read as. */
export class InvalidDocumentError extends Error {
	override readonly name = "InvalidDocumentError";

	constructor(
		record: RecordName,
		readonly issues: Array<Issue>,
	) {
		const reasons = issues.map(({ path, message }) => `${path || "the document"} ${message}`);
		super(`This isn't a valid ${record}: ${reasons.join(", ")}.`);
	}
}

/**
 * Reads a snapshot manifest. The version check comes first, so a manifest from another major
 * version gets the version diagnostic and not a list of schema errors.
 *
 * @throws IncompatibleSchemaVersionError for another major version.
 * @throws InvalidDocumentError for any other invalid document.
 */
export function readSnapshotManifest(document: unknown): SnapshotManifest {
	const found: unknown =
		typeof document === "object" && document !== null && "schemaVersion" in document
			? document.schemaVersion
			: undefined;
	const major = majorOf(found);
	if (typeof found === "string" && major !== undefined && major !== supportedMajor) {
		throw new IncompatibleSchemaVersionError(found);
	}
	const result = validate("snapshot-manifest", document);
	if (!result.ok) {
		throw new InvalidDocumentError("snapshot-manifest", result.issues);
	}
	return result.value;
}
