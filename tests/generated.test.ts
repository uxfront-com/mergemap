import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { generate } from "../packages/contracts/scripts/generate";

const file = "packages/contracts/src/generated.ts";
const path = join(import.meta.dirname, "..", file);

// `pnpm run generate` sets UPDATE_GENERATED, which rewrites the file before the comparison.
test(`${file} matches the schemas`, async () => {
	const fresh = await generate();
	if (process.env.UPDATE_GENERATED !== undefined) {
		writeFileSync(path, fresh);
	}
	expect(
		readFileSync(path, "utf8") === fresh,
		`${file} is stale: run \`pnpm run generate\` and commit the result.`,
	).toBe(true);
});
