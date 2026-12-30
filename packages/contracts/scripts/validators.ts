import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";
import { format } from "oxfmt";

import config from "../../../oxfmt.config";
import { references, schemas } from "../src/schemas";

const banner = `// Generated from schemas/ by scripts/validators.ts. Change a schema, then run \`pnpm run generate\`.`;

/** The one helper Ajv's output calls, as a CommonJS `require` that no browser has. */
const helperCall = `require("ajv/dist/runtime/ucs2length").default`;

/** A record's name as a JavaScript one: `review-mark` is `reviewMark`. */
const exportName = (record: string): string =>
	record.replaceAll(/-(\w)/g, (_, letter: string) => letter.toUpperCase());

async function formatted(file: string, source: string): Promise<string> {
	const { code, errors } = await format(file, source, config);
	if (errors.length > 0) {
		throw new Error(`oxfmt can't format ${file}: ${errors[0]?.message}`);
	}
	return code;
}

/** The content of `src/validators.generated.js`: each record's schema, compiled ahead of time, so
 * a page whose policy refuses `eval` can still validate. */
export function generateValidators(): Promise<string> {
	const ajv = new Ajv2020({
		strict: true,
		schemas,
		// `uint32` tells the Rust generator which integer to use. Each schema's `minimum` and
		// `maximum` hold the range here, so the format itself checks nothing.
		formats: { uint32: true },
		code: { source: true, esm: true },
	});
	const records = Object.entries(references);
	const compiled = standaloneCode(
		ajv,
		Object.fromEntries(records.map(([record, $ref]) => [exportName(record), $ref])),
	).replaceAll(helperCall, "ucs2length");
	if (compiled.includes("require(")) {
		throw new Error("Ajv's output calls a helper this script writes no import for.");
	}
	return formatted(
		"validators.generated.js",
		`${banner}

import ucs2lengthModule from "ajv/dist/runtime/ucs2length.js";

// Node gives a CommonJS module's exports as its default import, and a bundler may give their own.
const ucs2length = ucs2lengthModule.default ?? ucs2lengthModule;

${compiled.replace(`"use strict";`, "")}

export const validators = {
${records.map(([record]) => `${JSON.stringify(record)}: ${exportName(record)},`).join("\n")}
};
`,
	);
}

/** The content of `src/validators.generated.d.ts`, the types of the file above. */
export const generateValidatorTypes = (): Promise<string> =>
	formatted(
		"validators.generated.d.ts",
		`${banner}

import type { ErrorObject } from "ajv";

import type { Records } from "./generated";

/** Says whether a document is the record, and leaves what's wrong with it in its errors. */
export interface Validator {
	(document: unknown): boolean;
	errors?: Array<Pick<ErrorObject, "instancePath" | "message">> | null;
}

export declare const validators: Record<keyof Records, Validator>;
`,
	);
