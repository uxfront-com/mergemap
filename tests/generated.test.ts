import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test } from "vitest";

import { generate } from "../packages/contracts/scripts/generate";
import {
	generateValidators,
	generateValidatorTypes,
} from "../packages/contracts/scripts/validators";
import { generateTokens } from "../packages/ui/scripts/tokens";
import { languagesFolder } from "./fixtures";
import { generateFixtures } from "./fixtures/generate";

const root = join(import.meta.dirname, "..");
const update = process.env.UPDATE_GENERATED !== undefined;

// `pnpm run generate` sets UPDATE_GENERATED, which rewrites each file before the comparison.
test.each([
	["packages/contracts/src/generated.ts", "the schemas", generate],
	["packages/contracts/src/validators.generated.js", "the schemas", generateValidators],
	["packages/contracts/src/validators.generated.d.ts", "the schemas", generateValidatorTypes],
	["packages/ui/src/tokens.css", "the tokens", generateTokens],
])("%s matches %s", async (file, _source, write) => {
	const path = join(root, file);
	const fresh = await write();
	if (update) {
		writeFileSync(path, fresh);
	}
	expect(
		readFileSync(path, "utf8") === fresh,
		`${file} is stale: run \`pnpm run generate\` and commit the result.`,
	).toBe(true);
});

// A bundler and Node read the CommonJS helper it imports in two ways, and Vitest covers only one.
test("C15: the generated validators run in Node with no code made from a string", () => {
	const script = `
		const { validators } = await import(process.argv[1]);
		const text = (operationId) => ({ operationId, snapshotId: "s", action: { kind: "unmark-file", fileId: "f" } });
		console.log(JSON.stringify([text("op"), text("")].map(validators["review-event-request"])));
	`;
	const output = execFileSync(
		process.execPath,
		[
			"--disallow-code-generation-from-strings",
			"--input-type=module",
			"--eval",
			script,
			join(root, "packages/contracts/src/validators.generated.js"),
		],
		{ encoding: "utf8" },
	);
	expect(JSON.parse(output)).toEqual([true, false]);
});

/**
 * The files under `fixtures/` the generator owns: every JSON document, and the text under a
 * `source/` folder it writes into. Any other `source/` is written by hand, and so are the cases of
 * the language adapters. It never touches either.
 */
function generatedFiles(fresh: Map<string, string>, folder = "fixtures"): Array<string> {
	return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
		const entryPath = `${folder}/${entry.name}`;
		if (!entry.isDirectory()) {
			return isSource(folder) || entry.name.endsWith(".json") ? [entryPath] : [];
		}
		const byHand =
			entryPath === languagesFolder ||
			(entry.name === "source" &&
				!isSource(folder) &&
				![...fresh.keys()].some((file) => file.startsWith(`${entryPath}/`)));
		return byHand ? [] : generatedFiles(fresh, entryPath);
	});
}

const isSource = (folder: string): boolean => folder.split("/").includes("source");

const content = (document: string): string => readFileSync(join(root, document), "utf8");

// With UPDATE_GENERATED it also writes each file and removes one no case gives any more.
test("fixtures/ is what the generator writes", async () => {
	const fresh = await generateFixtures(root);
	if (update) {
		for (const document of generatedFiles(fresh).filter((document) => !fresh.has(document))) {
			rmSync(join(root, document));
		}
		for (const [document, text] of fresh) {
			mkdirSync(dirname(join(root, document)), { recursive: true });
			writeFileSync(join(root, document), text);
		}
	}
	const committed = generatedFiles(fresh);
	const stale = [
		...[...fresh.keys()].filter(
			(document) => !committed.includes(document) || content(document) !== fresh.get(document),
		),
		...committed.filter((document) => !fresh.has(document)),
	];
	expect(
		stale,
		"These fixture files are stale: run `pnpm run generate` and commit the result.",
	).toEqual([]);
});
