// Generated from schemas/ by scripts/validators.ts. Change a schema, then run `pnpm run generate`.

import type { ErrorObject } from "ajv";

import type { Records } from "./generated";

/** Says whether a document is the record, and leaves what's wrong with it in its errors. */
export interface Validator {
	(document: unknown): boolean;
	errors?: Array<Pick<ErrorObject, "instancePath" | "message">> | null;
}

export declare const validators: Record<keyof Records, Validator>;
