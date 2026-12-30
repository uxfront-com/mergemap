import { execFileSync } from "node:child_process";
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
import { join } from "node:path";

// Builds Inkline from its public source and installs it in `.inkline/`, which Git ignores. No
// manifest and no lockfile here names it, so the public build never needs it.

const repository = "https://github.com/uxfront-com/inkline.git";
/** The commit of Inkline 5 to build. To move it, change it here and run this script again. */
const commit = "96b673e2c35532d7d1604f767450026ab72f903a";

const target = join(import.meta.dirname, "../.inkline");
const work = mkdtempSync(join(tmpdir(), "mergemap-inkline-"));
const source = join(work, "source");
const install = join(work, "install");

function run(cwd: string, command: string, ...args: Array<string>): void {
	process.stdout.write(`> ${command} ${args.join(" ")}\n`);
	execFileSync(command, args, { cwd, stdio: "inherit" });
}

function packageName(folder: string): string {
	const { name } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
	return String(name);
}

try {
	mkdirSync(source);
	run(source, "git", "init", "--quiet");
	run(source, "git", "fetch", "--quiet", "--depth", "1", repository, commit);
	run(source, "git", "checkout", "--quiet", "FETCH_HEAD");

	const folder = join(source, "ui/vue");
	const name = packageName(folder);
	const root = packageName(source);
	run(source, "pnpm", "install", "--frozen-lockfile", "--filter", `${name}...`, "--filter", root);
	run(source, "pnpm", "exec", "turbo", "run", "build", `--filter=${name}`);

	// The package installs outside this workspace, so its own dependencies stay out of the lockfile.
	mkdirSync(join(install, "dist"), { recursive: true });
	run(folder, "pnpm", "pack", "--pack-destination", install);
	const [tarball] = globSync("*.tgz", { cwd: install });
	if (tarball === undefined) {
		throw new Error(`pnpm pack wrote no tarball in ${install}.`);
	}
	writeFileSync(
		join(install, "package.json"),
		JSON.stringify({ private: true, dependencies: { [name]: `file:./${tarball}` } }),
	);
	run(install, "pnpm", "install", "--ignore-workspace", "--config.auto-install-peers=false");

	const entry = `export * from ${JSON.stringify(`${name}/styled`)};\n`;
	writeFileSync(join(install, "dist/index.js"), entry);
	writeFileSync(join(install, "dist/index.d.ts"), entry);
	writeFileSync(join(install, "dist/index.css"), `@import ${JSON.stringify(`${name}/css`)};\n`);

	rmSync(target, { recursive: true, force: true });
	// A copy, since the temporary folder can be on another disk.
	cpSync(install, target, { recursive: true, verbatimSymlinks: true });
	process.stdout.write(`Inkline ${commit} is in packages/ui/.inkline.\n`);
} finally {
	rmSync(work, { recursive: true, force: true });
}
