import { spawnSync } from "node:child_process";
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vitest";

import { temporaryFolder } from "../src/test-support";

// Runs the build script in a copy, with a `cargo` that writes a file where Cargo would. The real
// build runs in the gate, before `tests/analyzer.test.ts`.

const source = join(import.meta.dirname, "..");
const linux = "x86_64-unknown-linux-gnu";

let folder: string;
let remove: () => void;
beforeEach(() => {
	({ folder, remove } = temporaryFolder());
	for (const file of ["package.json", "scripts/build.ts", "src/platforms.ts"]) {
		cpSync(join(source, file), join(folder, "packages/analyzer", file));
	}
	mkdirSync(join(folder, "bin"));
	const cargo = join(folder, "bin/cargo");
	writeFileSync(cargo, '#!/bin/sh\necho "$@" > arguments\n');
	chmodSync(cargo, 0o755);
});
afterEach(() => remove());

/** Runs the build, after `cargo` "built" an engine into a folder of its profile. */
function build(target: string, profile: string, profileFolder: string) {
	const built = join(folder, "target", target, profileFolder, "mergemap-engine");
	mkdirSync(dirname(built), { recursive: true });
	writeFileSync(built, `${target} ${profile}`);
	const { status, stderr } = spawnSync(process.execPath, ["scripts/build.ts"], {
		cwd: join(folder, "packages/analyzer"),
		encoding: "utf8",
		env: {
			PATH: `${join(folder, "bin")}:/usr/bin:/bin`,
			MERGEMAP_ENGINE_TARGET: target,
			MERGEMAP_ENGINE_PROFILE: profile,
		},
	});
	return { status, stderr };
}

const output = () => join(folder, "packages/analyzer/dist");

test("the build gives Cargo the lockfile, the target and the profile", () => {
	expect(build(linux, "release", "release")).toEqual({ status: 0, stderr: "" });
	const args = readFileSync(join(folder, "arguments"), "utf8").trim().split(" ");
	expect(args.slice(0, 6)).toEqual([
		"build",
		"--locked",
		"--package=mergemap-cli",
		"--bin=mergemap-engine",
		`--target=${linux}`,
		"--profile=release",
	]);
	expect(readdirSync(join(output(), linux))).toEqual(["mergemap-engine"]);
});

test("the build finds Cargo's `dev` profile, and leaves no engine of an earlier build", () => {
	build("aarch64-apple-darwin", "release", "release");
	expect(build(linux, "dev", "debug").status).toBe(0);
	expect(readdirSync(output())).toEqual([linux]);
	expect(readFileSync(join(output(), linux, "mergemap-engine"), "utf8")).toBe(`${linux} dev`);
});

test("the build refuses a target it doesn't know", () => {
	const { status, stderr } = build("wasm32-wasip1", "release", "release");
	expect(status).toBe(1);
	expect(stderr).toContain("The engine can't be built for wasm32-wasip1.");
	expect(existsSync(join(folder, "arguments"))).toBe(false);
});
