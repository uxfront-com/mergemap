import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test } from "vitest";

import { generate } from "../packages/contracts/scripts/generate";
import { generateFixtures } from "./fixtures/generate";

const root = join(import.meta.dirname, "..");
const file = "packages/contracts/src/generated.ts";
const path = join(root, file);
const update = process.env.UPDATE_GENERATED !== undefined;

// `pnpm run generate` sets UPDATE_GENERATED, which rewrites the file before the comparison.
test(`${file} matches the schemas`, async () => {
	const fresh = await generate();
	if (update) {
		writeFileSync(path, fresh);
	}
	expect(
		readFileSync(path, "utf8") === fresh,
		`${file} is stale: run \`pnpm run generate\` and commit the result.`,
	).toBe(true);
});

/** The JSON files under `fixtures/`, but for the text under a case's `source/`, which is written by hand. */
function fixtureDocuments(folder = "fixtures"): Array<string> {
	return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((entry) => {
		const entryPath = `${folder}/${entry.name}`;
		if (entry.isDirectory()) {
			return entry.name === "source" ? [] : fixtureDocuments(entryPath);
		}
		return entry.name.endsWith(".json") ? [entryPath] : [];
	});
}

const content = (document: string): string => readFileSync(join(root, document), "utf8");

// With UPDATE_GENERATED it also writes each document and removes one no case gives any more.
test("fixtures/ is what the generator writes", async () => {
	const fresh = await generateFixtures(root);
	if (update) {
		for (const document of fixtureDocuments().filter((document) => !fresh.has(document))) {
			rmSync(join(root, document));
		}
		for (const [document, text] of fresh) {
			mkdirSync(dirname(join(root, document)), { recursive: true });
			writeFileSync(join(root, document), text);
		}
	}
	const committed = fixtureDocuments();
	const stale = [
		...[...fresh.keys()].filter(
			(document) => !committed.includes(document) || content(document) !== fresh.get(document),
		),
		...committed.filter((document) => !fresh.has(document)),
	];
	expect(
		stale,
		"These fixture documents are stale: run `pnpm run generate` and commit the result.",
	).toEqual([]);
});
