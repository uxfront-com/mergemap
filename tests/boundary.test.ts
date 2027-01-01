import {
	cpSync,
	globSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { expect, onTestFinished, test } from "vitest";

import { violations } from "./boundary";
import type { Violation } from "./boundary";

const root = join(import.meta.dirname, "..");

/** What a copy leaves behind: nothing a rule reads on a clean tree, and the build's output. */
const leftBehind = new Set(["node_modules", "target", ".turbo", ".nuxt", "dist", ".git"]);

/** How a file's content changes. */
type Edit = (content: string) => string;

/** A file's new content, or how its content changes. */
type Change = string | Edit;

/** The fields a test plants in a package.json. */
interface ManifestFields {
	dependencies?: Record<string, string>;
	peerDependencies?: Record<string, string>;
	imports?: Record<string, string | Record<string, string>>;
}

/** The fields a test plants in a source map. */
interface SourceMapFields {
	sourceRoot?: string;
	sources?: Array<string | null>;
	sections?: Array<{ map: SourceMapFields }>;
}

/** The violations in a temporary copy of the repository with the changes planted in it. */
function violationsWith(changes: Record<string, Change>): Array<Violation> {
	const copy = mkdtempSync(join(tmpdir(), "mergemap-boundary-"));
	onTestFinished(() => rmSync(copy, { recursive: true }));
	cpSync(root, copy, {
		recursive: true,
		filter: (source) => !leftBehind.has(basename(source)),
	});
	expect(violations(copy)).toEqual([]);
	for (const [file, change] of Object.entries(changes)) {
		const path = join(copy, file);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, typeof change === "string" ? change : change(readFileSync(path, "utf8")));
	}
	return violations(copy);
}

// Every planted name is reserved: the `@planted` scope, the `.invalid` domain and a folder named `elsewhere`.
const contracts = "packages/contracts";
const planted = `${contracts}/planted.mjs`;
const manifest = `${contracts}/package.json`;
const engineManifest = "crates/engine/Cargo.toml";
const workflow = ".github/workflows/planted.yml";
const sourceMap = `${contracts}/dist/x.js.map`;
const outside = "../../../elsewhere";
const web = "apps/web";

/** Every edit, one after another. */
const both =
	(...edits: Array<Edit>): Edit =>
	(content) =>
		edits.reduce((text, edit) => edit(text), content);

const append =
	(text: string): Edit =>
	(content) =>
		content + text;

/** Plants fields in a package.json, beside the dependencies the package already has. */
const withManifest =
	(fields: ManifestFields): Edit =>
	(content) => {
		const manifest = JSON.parse(content);
		return JSON.stringify({
			...manifest,
			...fields,
			dependencies: { ...manifest.dependencies, ...fields.dependencies },
		});
	};

/** Adds a dependency to the `packages/contracts` importer in pnpm-lock.yaml. */
const withLocked =
	(name: string, version: string): Edit =>
	(content) =>
		content.replace(
			// The importer's first group, whichever it is.
			new RegExp(String.raw`^  ${contracts}:\n    \w+:\n`, "m"),
			`$&      '${name}':\n        specifier: ${version}\n        version: ${version}\n`,
		);

/** Adds an entry under `packages` in pnpm-lock.yaml. */
const withPackage =
	(key: string, resolution: string): Edit =>
	(content) =>
		content.replace("\npackages:\n", `$&\n  '${key}':\n    resolution: ${resolution}\n`);

const cargoPackage = (name: string, source?: string): string =>
	`\n[[package]]\nname = "${name}"\nversion = "1.0.0"\n${source === undefined ? "" : `source = "${source}"\n`}`;

const map = (fields: SourceMapFields): string => JSON.stringify({ version: 3, ...fields });

/** A source map as the `sourceMappingURL` a build writes at the end of a file. */
const inlineMap = (fields: SourceMapFields, encoding: "base64" | "uri"): string =>
	encoding === "base64"
		? `sourceMappingURL=data:application/json;charset=utf-8;base64,${Buffer.from(map(fields)).toString("base64")}`
		: `sourceMappingURL=data:application/json,${encodeURIComponent(map(fields))}`;

const imported = (file: string, detail: string): Violation => ({ rule: "import", file, detail });
const locked = (file: string, detail: string): Violation => ({ rule: "lockfile", file, detail });
const mapped = (file: string, detail: string): Violation => ({
	rule: "source map",
	file,
	detail,
});
const inWorkflow = (line: number, detail: string): Violation => ({
	rule: "workflow",
	file: `${workflow}:${line}`,
	detail,
});

// Joined at run time, so no line here has the shape of a credential.
const plantedToken = ["gh", "p_", "a".repeat(36)].join("");
const plantedKeyHeader = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");

test("the repository has no boundary violation", () => {
	expect(violations(root)).toEqual([]);
});

test.each<{ name: string; changes: Record<string, Change>; expected: Array<Violation> }>([
	{
		name: "import: a package no manifest declares",
		changes: { [planted]: 'import "@planted/x";\n' },
		expected: [imported(planted, `@planted/x isn't a dependency in ${manifest}`)],
	},
	{
		name: "import: every static form",
		changes: {
			[planted]: [
				'import a from "@planted/a/deep";',
				'export * from "planted-b";',
				'const c = await import("@planted/c");',
				"const d = require('planted-d');",
				"const e = await import(`planted-e`);",
				'const f = await import("@planted/f", { with: { type: "json" } });',
				'const g = await import(/* lazy */ "@planted/g");',
				'const h = require(\n\t// lazy\n\t"planted-h",\n);',
				'import i from /* lazy */ "planted-i";',
				'const j = await import /* lazy */ ("@planted/j");',
				'export*as"k"from"planted-k";',
				"",
			].join("\n"),
		},
		expected: [
			"@planted/a/deep",
			"planted-b",
			"@planted/c",
			"planted-d",
			"planted-e",
			"@planted/f",
			"@planted/g",
			"planted-h",
			"planted-i",
			"@planted/j",
			"planted-k",
		].map((specifier) => imported(planted, `${specifier} isn't a dependency in ${manifest}`)),
	},
	{
		name: "import: a path that leaves the repository",
		changes: { [planted]: `import "${outside}/x.js";\nimport "/elsewhere/x.js";\n` },
		expected: [
			imported(planted, `${outside}/x.js leaves the repository`),
			imported(planted, "/elsewhere/x.js leaves the repository"),
		],
	},
	{
		name: "import: a dependency linked from outside the repository, and a subpath import of it",
		changes: {
			[planted]: 'import "@planted/x";\nimport "#x";\n',
			[manifest]: withManifest({
				dependencies: { "@planted/x": `link:${outside}/x` },
				imports: { "#x": "@planted/x" },
			}),
			"pnpm-lock.yaml": withLocked("@planted/x", `link:${outside}/x`),
		},
		expected: [
			imported(planted, `@planted/x resolves to link:${outside}/x, outside the repository`),
			imported(
				planted,
				`#x points at @planted/x, which resolves to link:${outside}/x, outside the repository`,
			),
			locked(
				"pnpm-lock.yaml",
				`@planted/x in ${contracts} resolves to link:${outside}/x, outside the repository`,
			),
		],
	},
	{
		name: "import: a subpath import with no entry, with a target outside its package, and with another as its target",
		changes: {
			[planted]: 'import "#none";\nimport "#out/x.js";\nimport "#again";\nimport "#second";\n',
			[manifest]: withManifest({
				imports: {
					"#out/*": { default: `./${outside}/*` },
					"#again": "#none",
					"#second": { types: "./src/index.ts", default: "@planted/x" },
				},
			}),
		},
		expected: [
			imported(planted, `#none has no entry in the imports of ${manifest}`),
			imported(planted, `#out/x.js points at ./${outside}/x.js, outside its package`),
			imported(planted, "#again points at #none, another subpath import"),
			imported(planted, `#second points at @planted/x, which isn't a dependency in ${manifest}`),
		],
	},
	{
		name: "import: a declared package the lockfile resolves nowhere",
		changes: {
			[planted]: 'import "@planted/x";\n',
			[manifest]: withManifest({ peerDependencies: { "@planted/x": "^1.0.0" } }),
		},
		expected: [imported(planted, "@planted/x is declared, and pnpm-lock.yaml resolves it nowhere")],
	},
	{
		name: "import: a declared package the lockfile resolves from another host",
		changes: {
			[planted]: 'import "@planted/x";\n',
			[manifest]: withManifest({ dependencies: { "@planted/x": "^1.0.0" } }),
			"pnpm-lock.yaml": both(
				withLocked("@planted/x", "1.0.0(@planted/peer@1.0.0)"),
				withPackage("@planted/x@1.0.0", "{tarball: https://registry.invalid/x.tgz}"),
			),
		},
		expected: [
			imported(
				planted,
				"@planted/x resolves to @planted/x@1.0.0, which resolves from https://registry.invalid/x.tgz",
			),
			locked("pnpm-lock.yaml", "@planted/x@1.0.0 resolves from https://registry.invalid/x.tgz"),
			locked(
				"pnpm-lock.yaml",
				`@planted/x in ${contracts} resolves to @planted/x@1.0.0, which resolves from https://registry.invalid/x.tgz`,
			),
		],
	},
	{
		name: "import: a crate from Git, from another registry and from a path outside the repository",
		changes: {
			[engineManifest]: append(
				[
					"",
					"[dependencies.planted-a]",
					'git = "https://git.invalid/a"',
					"[dependencies.planted-b]",
					'version = "1"',
					'registry = "planted"',
					"[dependencies.planted-c]",
					`path = "${outside}/c"`,
					"",
					"[target.'cfg(unix)'.dev-dependencies]",
					'planted-d = { version = "1", registry-index = "https://index.invalid/" }',
					"",
				].join("\n"),
			),
		},
		expected: [
			imported(engineManifest, "planted-a sets git, so it isn't from crates.io"),
			imported(engineManifest, "planted-b sets registry, so it isn't from crates.io"),
			imported(engineManifest, `planted-c has the path ${outside}/c, outside the repository`),
			imported(engineManifest, "planted-d sets registry-index, so it isn't from crates.io"),
		],
	},
	{
		name: "import: a manifest that can't be read",
		changes: { [engineManifest]: "[package\n" },
		expected: [
			imported(engineManifest, expect.stringMatching(/^can't be read: /)),
			locked("Cargo.lock", "mergemap-engine 0.0.0 has no source and no manifest under crates/"),
		],
	},
	{
		name: "import: a bare import with no space around it, after a string",
		changes: { [planted]: '"use strict";import"@planted/x";\n"a"\nimport"@planted/y";\n' },
		expected: [
			imported(planted, `@planted/x isn't a dependency in ${manifest}`),
			imported(planted, `@planted/y isn't a dependency in ${manifest}`),
		],
	},
	{
		name: "import: what is public passes",
		changes: {
			[planted]: [
				'import "node:fs";',
				'import "fs/promises";',
				'import "./src/index.ts";',
				'import "@mergemap/contracts";',
				'import "vitest/config";',
				'import "#index";',
				'import "#src/index.ts";',
				"const name = 'x';",
				"const kinds = [\"import\" , \"call\", 'import' , 'call'];",
				'const fields = ["a.from", "to", \'from\' , \'to\', { "from":"x" }, ["from"], "x"];',
				"await import(`@planted/${name}`);",
				"await import(name);",
				"",
			].join("\n"),
			[`${contracts}/dist/planted.js`]: 'import "@planted/x";\n',
			[`${contracts}/planted.md`]: 'import "@planted/x";\n',
			[manifest]: withManifest({
				imports: { "#index": { types: "./src/index.ts", default: "vitest" }, "#src/*": "./src/*" },
			}),
			[engineManifest]: append(
				'\n[dependencies.planted-a]\nversion = "1"\n[dependencies.planted-b]\nversion = "1"\npath = "../planted-b"\n',
			),
		},
		expected: [],
	},
	{
		name: "lockfile: a tarball from another host and a Git resolution in pnpm-lock.yaml",
		changes: {
			"pnpm-lock.yaml": both(
				withPackage("@planted/w@1.0.0", "~"),
				withPackage("@planted/z@1.0.0", "{tarball: planted.tgz}"),
				withPackage(
					"@planted/y@https://git.invalid/y.git#0000000",
					"{commit: '0000000', repo: https://git.invalid/y.git, type: git}",
				),
				withPackage(
					"@planted/x@1.0.0",
					"{integrity: sha512-planted, tarball: https://registry.invalid/x.tgz}",
				),
			),
		},
		expected: [
			locked("pnpm-lock.yaml", "@planted/x@1.0.0 resolves from https://registry.invalid/x.tgz"),
			locked(
				"pnpm-lock.yaml",
				"@planted/y@https://git.invalid/y.git#0000000 isn't from a public registry",
			),
			locked("pnpm-lock.yaml", "@planted/z@1.0.0 resolves from planted.tgz"),
			locked("pnpm-lock.yaml", "@planted/w@1.0.0 has no resolution"),
		],
	},
	{
		name: "lockfile: an importer linked outside the repository, and one with no package",
		changes: {
			"pnpm-lock.yaml": both(
				withLocked("@planted/y", "file:../planted-y.tgz"),
				withLocked("@planted/x", `link:${outside}/x`),
			),
		},
		expected: [
			locked(
				"pnpm-lock.yaml",
				`@planted/x in ${contracts} resolves to link:${outside}/x, outside the repository`,
			),
			locked(
				"pnpm-lock.yaml",
				`@planted/y in ${contracts} resolves to file:../planted-y.tgz, which pnpm-lock.yaml has no package for`,
			),
		],
	},
	{
		name: "lockfile: a source other than crates.io, and no source and no manifest, in Cargo.lock",
		changes: {
			"Cargo.lock": append(
				cargoPackage("planted-a", "registry+https://index.invalid/") + cargoPackage("planted-b"),
			),
		},
		expected: [
			locked("Cargo.lock", "planted-a 1.0.0 resolves from registry+https://index.invalid/"),
			locked("Cargo.lock", "planted-b 1.0.0 has no source and no manifest under crates/"),
		],
	},
	{
		name: "lockfile: a lockfile that can't be read",
		changes: { "Cargo.lock": "[[package\n" },
		expected: [locked("Cargo.lock", expect.stringMatching(/^can't be read: /))],
	},
	{
		name: "lockfile: a registry or a credential in a committed setting",
		changes: {
			".npmrc":
				"# registry=https://registry.invalid/\n@planted:registry=https://registry.invalid/\n//registry.invalid/:_authToken=planted\n",
			[`${contracts}/.npmrc`]: "registry = https://registry.invalid/\n",
			"pnpm-workspace.yaml": append('\nregistries:\n  "@planted": https://registry.invalid/\n'),
			".cargo/config.toml":
				'[registries.planted]\nindex = "sparse+https://index.invalid/"\n\n[source.crates-io]\nreplace-with = "planted"\n',
			[`${contracts}/.cargo/config`]: '[registry]\ndefault = "planted"\n',
		},
		expected: [
			locked(".npmrc", "sets @planted:registry"),
			locked(".npmrc", "sets //registry.invalid/:_authToken"),
			locked(`${contracts}/.npmrc`, "sets registry"),
			locked("pnpm-workspace.yaml", "sets registries"),
			locked(".cargo/config.toml", "sets [registries]"),
			locked(".cargo/config.toml", "sets [source]"),
			locked(`${contracts}/.cargo/config`, "sets [registry]"),
		],
	},
	{
		name: "lockfile: what is public passes",
		changes: {
			"pnpm-lock.yaml": both(
				withLocked("@planted/alias", "@planted/x@1.0.0"),
				withPackage(
					"@planted/x@1.0.0",
					"{integrity: sha512-planted, tarball: https://registry.npmjs.org/x/-/x-1.0.0.tgz}",
				),
			),
			"Cargo.lock": append(
				cargoPackage("planted-a", "registry+https://github.com/rust-lang/crates.io-index"),
			),
			".npmrc": "; registry=https://registry.invalid/\nsave-exact=true\n",
			".cargo/config.toml": '[build]\njobs = 2\n\n[alias]\nt = "test"\n',
			[`${contracts}/config.toml`]: '[source]\nname = "planted"\n',
		},
		expected: [],
	},
	{
		name: "source map: a source outside the repository",
		changes: {
			[sourceMap]: map({ sources: [`../${outside}/src/a.ts`, "../src/index.ts"] }),
			[`${contracts}/dist/y.js.map`]: map({
				sourceRoot: `../${outside}`,
				sources: ["b.ts", "/elsewhere/c.ts", "webpack://planted/d.ts"],
			}),
			[`${contracts}/dist/z.js.map`]: map({
				sections: [{ map: { sources: ["/elsewhere/e.ts"] } }],
			}),
			[`${contracts}/dist/x.js`]: `export {};\n//# ${inlineMap({ sources: [`../${outside}/src/f.ts`] }, "base64")}\n`,
			[`${contracts}/dist/x.css`]: `a {}\n/*# ${inlineMap({ sources: ["/elsewhere/g.css"] }, "uri")} */\n`,
		},
		expected: [
			mapped(`${contracts}/dist/x.css`, "names /elsewhere/g.css, outside the repository"),
			mapped(`${contracts}/dist/x.js`, `names ../${outside}/src/f.ts, outside the repository`),
			mapped(sourceMap, `names ../${outside}/src/a.ts, outside the repository`),
			mapped(`${contracts}/dist/y.js.map`, `names ../${outside}/b.ts, outside the repository`),
			mapped(`${contracts}/dist/y.js.map`, "names /elsewhere/c.ts, outside the repository"),
			mapped(`${contracts}/dist/y.js.map`, "names webpack://planted/d.ts, outside the repository"),
			mapped(`${contracts}/dist/z.js.map`, "names /elsewhere/e.ts, outside the repository"),
		],
	},
	{
		name: "source map: a map that can't be read",
		changes: {
			[sourceMap]: "{",
			[`${contracts}/dist/x.js`]: "//# sourceMappingURL=data:application/json;base64,e30x\n",
		},
		expected: [
			mapped(`${contracts}/dist/x.js`, expect.stringMatching(/^can't be read: /)),
			mapped(sourceMap, expect.stringMatching(/^can't be read: /)),
		],
	},
	{
		name: "source map: what is inside the repository passes",
		changes: {
			[sourceMap]: map({ sourceRoot: "..", sources: ["src/index.ts", null] }),
			[`${contracts}/node_modules/x/x.js.map`]: map({ sources: ["/elsewhere/a.ts"] }),
			[`${contracts}/dist/x.js`]: `export {};\n//# ${inlineMap({ sources: ["../src/index.ts"] }, "base64")}\n//# sourceMappingURL=x.js.map\n`,
			[`${contracts}/dist/x.txt`]: `${inlineMap({ sources: ["/elsewhere/a.ts"] }, "base64")}\n`,
		},
		expected: [],
	},
	{
		name: "workflow: a literal credential and a reference to a stored one",
		changes: {
			[workflow]: [
				"name: Planted",
				"on: workflow_dispatch",
				"jobs:",
				"  a:",
				"    runs-on: ubuntu-latest",
				"    env:",
				"      PLANTED_TOKEN: abc123abc123abc123abc123",
				"    steps:",
				'      - run: echo "${{ secrets.PLANTED }}"',
				'      - run: echo "${{ toJSON(secrets) }}"',
				`      - run: echo ${plantedToken}`,
				`      - run: echo "${plantedKeyHeader}"`,
				"      - uses: planted/action@v1",
				"        with:",
				"          token: planted",
				"          password: 'planted'",
				"          PLANTED_KEY: ${{ github.token }}-planted",
				"          value: ${{ SECRETS['PLANTED'] }} ${{ secrets.GITHUB_TOKEN }}",
				"  b:",
				"    uses: ./.github/workflows/ci.yml",
				"    secrets: inherit",
				"  c:",
				"    runs-on: ubuntu-latest",
				"    env: { PLANTED_TOKEN: abc123abc123abc123abc123, PLANTED: planted }",
				"    steps:",
				"      - run: echo",
				"        env:",
				"          PLANTED_SECRET:",
				"            abc123abc123abc123abc123",
				'          "PLANTED_PASSWORD": abc123abc123abc123abc123',
				"          PLANTED_KEY: |",
				"            abc123abc123abc123abc123",
				`          PLANTED_TOKEN: ${plantedToken}`,
				"",
			].join("\n"),
		},
		expected: [
			inWorkflow(7, "gives PLANTED_TOKEN a literal value"),
			inWorkflow(9, "refers to a stored secret"),
			inWorkflow(10, "refers to a stored secret"),
			inWorkflow(11, "holds a credential"),
			inWorkflow(12, "holds a credential"),
			inWorkflow(15, "gives token a literal value"),
			inWorkflow(16, "gives password a literal value"),
			inWorkflow(17, "gives PLANTED_KEY a literal value"),
			inWorkflow(18, "refers to a stored secret"),
			inWorkflow(21, "refers to a stored secret"),
			inWorkflow(24, "gives PLANTED_TOKEN a literal value"),
			inWorkflow(28, "gives PLANTED_SECRET a literal value"),
			inWorkflow(30, "gives PLANTED_PASSWORD a literal value"),
			inWorkflow(31, "gives PLANTED_KEY a literal value"),
			inWorkflow(33, "holds a credential"),
		],
	},
	{
		name: "import: a private package in a Nuxt page",
		changes: {
			[`${web}/app/pages/planted.vue`]:
				'<script setup lang="ts">\nimport x from "@planted/x";\n</script>\n',
		},
		expected: [
			imported(
				`${web}/app/pages/planted.vue`,
				`@planted/x isn't a dependency in ${web}/package.json`,
			),
		],
	},
	{
		name: "import: a file Nuxt generates isn't source",
		changes: { [`${web}/.nuxt/planted.mjs`]: 'import "@planted/x";\n' },
		expected: [],
	},
	{
		name: "source map: an outside source in Nuxt's build",
		changes: {
			[`${web}/dist/public/_nuxt/x.js.map`]: map({ sources: [`../../../${outside}/x.ts`] }),
		},
		expected: [
			mapped(
				`${web}/dist/public/_nuxt/x.js.map`,
				`names ../../../${outside}/x.ts, outside the repository`,
			),
		],
	},
	{
		name: "workflow: the workflow's own token and a key that holds no credential pass",
		changes: {
			[workflow]: [
				"name: Planted",
				"on: workflow_dispatch",
				"jobs:",
				"  a:",
				"    runs-on: ubuntu-latest",
				"    env:",
				"      GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}",
				'      PLANTED_TOKEN: "${{ github.token }}"',
				"    steps:",
				"      - uses: planted/cache@v1",
				"        with:",
				"          key: planted-v1",
				"          token: ${{ secrets.github_token }}",
				"          PLANTED_TOKEN:",
				"          PLANTED_SECRET: { planted: planted }",
				"",
			].join("\n"),
			".github/planted.yml": "env:\n  PLANTED_TOKEN: planted\n",
		},
		expected: [],
	},
	{
		name: "workflow: a workflow that can't be read",
		changes: { [workflow]: "jobs: {\n" },
		expected: [
			{ rule: "workflow", file: workflow, detail: expect.stringMatching(/^can't be read: /) },
		],
	},
])("$name", ({ changes, expected }) => {
	expect(violationsWith(changes)).toEqual(expected);
});

// The gate builds first. With no map in the build, the source map rule would pass on nothing.
test("the Nuxt app's build wrote a source map for the rule to read", () => {
	expect(globSync(`${web}/dist/public/**/*.map`, { cwd: root })).not.toEqual([]);
});
