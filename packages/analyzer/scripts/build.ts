import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { enginePath, outputFolder, platforms, targetOf, thisPlatform } from "../src/platforms.ts";

// Builds the engine with Cargo and copies it to where `src/platforms.ts` looks for it.

const root = join(import.meta.dirname, "../../..");
const targets: Array<string> = Object.values(platforms);

/** The Rust target and the Cargo profile, from the environment or for this machine. */
const target = process.env.MERGEMAP_ENGINE_TARGET || targetOf(thisPlatform);
const profile = process.env.MERGEMAP_ENGINE_PROFILE || "release";
if (target === undefined || !targets.includes(target)) {
	throw new Error(
		`The engine can't be built for ${target ?? thisPlatform}. Set MERGEMAP_ENGINE_TARGET to one of ${targets.join(", ")}.`,
	);
}

const cargoFolder = join(root, "target");
// Each setting is given, so a person's own Cargo settings don't move the output.
const args = [
	"build",
	"--locked",
	"--package=mergemap-cli",
	"--bin=mergemap-engine",
	`--target=${target}`,
	`--profile=${profile}`,
	`--target-dir=${cargoFolder}`,
];
execFileSync("cargo", args, { cwd: root, stdio: "inherit" });

// Turborepo caches all of `dist/`, so an engine left from another build would come back stale.
rmSync(outputFolder, { recursive: true, force: true });
const output = enginePath(target);
const temporary = `${output}.${process.pid}`;
mkdirSync(dirname(output), { recursive: true });
// Cargo names the folder of its `dev` profile `debug`.
copyFileSync(
	join(cargoFolder, target, profile === "dev" ? "debug" : profile, "mergemap-engine"),
	temporary,
);
// macOS can kill an executable that was written over after it ran, and a rename doesn't write.
renameSync(temporary, output);
