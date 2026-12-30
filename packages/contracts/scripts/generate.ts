import { fileURLToPath } from "node:url";

import { compile } from "json-schema-to-typescript";
import { format } from "oxfmt";

import config from "../../../oxfmt.config";
import version from "../schemas/version.json" with { type: "json" };
import { references } from "../src/schemas";

const banner = `// Generated from schemas/ by scripts/generate.ts. Change a schema, then run \`pnpm run generate\`.`;

/** `T[]` and `(A | B)[]` as `Array<…>`, which the lint rule asks for. */
function withGenericArrays(source: string): string {
	return source.replaceAll(/(?:\(([^()\n]+)\)|\b(\w+))\[\]/g, (_, union, name) => {
		return `Array<${union ?? name}>`;
	});
}

/** The content of `src/generated.ts`: the contract's version, the engine protocol's
 * version and one type for each schema. */
export async function generate(): Promise<string> {
	const root = {
		title: "Records",
		description: "Each record `validate` can check, by name.",
		type: "object" as const,
		additionalProperties: false,
		required: Object.keys(references),
		properties: Object.fromEntries(
			Object.entries(references).map(([record, $ref]) => [record, { $ref }]),
		),
	};
	// `additionalProperties: false` only leaves the index signature out of each type. No schema
	// refuses an unknown field.
	const types = await compile(root, root.title, {
		cwd: fileURLToPath(new URL("../schemas/", import.meta.url)),
		additionalProperties: false,
		bannerComment: "",
		format: false,
	});
	const source = `${banner}\n\nexport const SCHEMA_VERSION = ${JSON.stringify(version.version)};\n\nexport const PROTOCOL_VERSION = ${version.protocol};\n\n${withGenericArrays(types)}`;
	const { code, errors } = await format("generated.ts", source, config);
	if (errors.length > 0) {
		throw new Error(`oxfmt can't format the generated types: ${errors[0]?.message}`);
	}
	return code;
}
