import { globSync, readFileSync } from "node:fs";
import { dirname, join, matchesGlob } from "node:path";

import { expect, test } from "vitest";

const root = join(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");

// LICENSE.md owns the mapping: one row for each path with a licence of its own, and one for the rest.
const rows = [
	...read("LICENSE.md").matchAll(
		/^\| *(?:`(?<path>[^`]+)`|Everything else) *\| *`(?<licence>[^`]+)` *\|$/gm,
	),
].map((row) => ({ path: row.groups?.path, licence: row.groups?.licence }));

function licenceFor(directory: string): string {
	const row =
		rows.find(({ path }) => path !== undefined && matchesGlob(directory, path)) ??
		rows.find(({ path }) => path === undefined);
	if (row?.licence === undefined) {
		throw new Error(`LICENSE.md has no row for ${directory} and no "Everything else" row.`);
	}
	return row.licence;
}

function declaredLicence(manifest: string): string | undefined {
	const text = read(manifest);
	if (manifest.endsWith("Cargo.toml")) {
		return /^license = "(?<licence>.+)"$/m.exec(text)?.groups?.licence;
	}
	const { license } = JSON.parse(text);
	return typeof license === "string" ? license : undefined;
}

const manifests = globSync(
	["package.json", "{apps,packages}/*/package.json", "crates/**/Cargo.toml"],
	{ cwd: root },
).filter((manifest) => manifest !== "Cargo.toml" || /^\[package\]$/m.test(read(manifest)));

test.each(manifests)("%s declares the licence LICENSE.md gives its path", (manifest) => {
	expect(declaredLicence(manifest)).toBe(licenceFor(dirname(manifest)));
});

// The root carries both texts in LICENSES/, so only a package or a crate needs a copy of its own.
test.each(manifests.filter((manifest) => dirname(manifest) !== "."))(
	"%s sits beside a LICENSE that matches its licence's text",
	(manifest) => {
		const directory = dirname(manifest);
		const [text] = globSync(`LICENSES/${licenceFor(directory)}.*`, { cwd: root });
		if (text === undefined) {
			throw new Error(`LICENSES/ has no text for ${licenceFor(directory)}.`);
		}
		expect(read(join(directory, "LICENSE"))).toBe(read(text));
	},
);
