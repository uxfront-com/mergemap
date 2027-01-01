import { chmodSync, cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { build } from "vite";

// Builds the command into one folder: the program as one file, the search for repeated edits that it
// runs on a thread of its own as another, the review app in `web/`, and the
// engine where `packages/analyzer` looks for it from a bundle, in `<Rust target>/`.

const root = join(import.meta.dirname, "../../..");
const output = join(import.meta.dirname, "../dist");
const pages = ["index.html", "200.html", "404.html"];
const recorded = '<meta name="mergemap-provider" content="recorded">';
const local = '<meta name="mergemap-provider" content="local">';

rmSync(output, { recursive: true, force: true });
for (const { name, banner } of [
	{ name: "main", banner: "#!/usr/bin/env node" },
	{ name: "patterns-worker" },
]) {
	await build({
		configFile: false,
		root: join(import.meta.dirname, ".."),
		logLevel: "warn",
		ssr: { noExternal: true },
		build: {
			ssr: `src/${name}.ts`,
			outDir: output,
			emptyOutDir: false,
			target: "node24",
			rolldownOptions: {
				output: { entryFileNames: `${name}.mjs`, codeSplitting: false, banner },
			},
		},
	});
}
chmodSync(join(output, "main.mjs"), 0o755);

cpSync(join(root, "packages/analyzer/dist"), output, { recursive: true });

// A source map names its sources from where the app's own build put it, so none comes along.
cpSync(join(root, "apps/web/dist/public"), join(output, "web"), {
	recursive: true,
	filter: (source) => !source.endsWith(".map"),
});
for (const page of pages) {
	const path = join(output, "web", page);
	const parts = readFileSync(path, "utf8").split(recorded);
	if (parts.length !== 2) {
		throw new Error(
			`${page} has the tag ${recorded} ${parts.length - 1} times, and needs it once.`,
		);
	}
	writeFileSync(path, parts.join(local));
}
