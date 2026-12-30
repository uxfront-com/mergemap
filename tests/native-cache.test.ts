import { execFileSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { afterAll, beforeAll, expect, test } from "vitest";

// Turborepo gives back a cached engine when its hash of the build is the same, so the hash has to
// hold everything the engine is built from. The changes are made in a copy, never in the checkout.

const root = join(import.meta.dirname, "..");
const copied = [
	"package.json",
	"pnpm-workspace.yaml",
	"pnpm-lock.yaml",
	"turbo.json",
	"Cargo.toml",
	"Cargo.lock",
	"rust-toolchain.toml",
	"crates",
	"packages/analyzer",
	"packages/contracts",
];
const leftBehind = new Set(["node_modules", "dist", ".turbo"]);
const TIME_LIMIT = 60_000;

let copy: string;
let unchanged: string;

/** Turborepo's hash of the engine's build, with nothing built. */
function hashWith(variables: Record<string, string> = {}): string {
	const output = execFileSync(
		join(root, "node_modules/.bin/turbo"),
		["run", "build", "--filter=@mergemap/analyzer", "--dry=json"],
		{
			cwd: copy,
			encoding: "utf8",
			env: {
				PATH: process.env.PATH,
				HOME: process.env.HOME,
				TURBO_TELEMETRY_DISABLED: "1",
				npm_config_user_agent: "pnpm/1.0.0 npm/? node/v1.0.0 linux x64",
				...variables,
			},
			stdio: ["ignore", "pipe", "pipe"],
		},
	);
	const { tasks } = JSON.parse(output);
	expect(tasks).toMatchObject([{ taskId: "@mergemap/analyzer#build" }]);
	return String(tasks[0].hash);
}

beforeAll(() => {
	copy = mkdtempSync(join(tmpdir(), "mergemap-native-cache-"));
	for (const path of copied) {
		cpSync(join(root, path), join(copy, path), {
			recursive: true,
			filter: (source) => !leftBehind.has(basename(source)),
		});
	}
	unchanged = hashWith();
}, TIME_LIMIT);
afterAll(() => rmSync(copy, { recursive: true, force: true }));

test.each([
	["a Rust source", "crates/engine/src/request.rs", "// changed\n"],
	["a Cargo manifest", "crates/engine/Cargo.toml", "# changed\n"],
	["Cargo.lock", "Cargo.lock", "# changed\n"],
	["rust-toolchain.toml", "rust-toolchain.toml", "# changed\n"],
])("a change to %s builds the engine again", { timeout: TIME_LIMIT }, (_name, file, line) => {
	appendFileSync(join(copy, file), line);
	try {
		expect(hashWith()).not.toBe(unchanged);
	} finally {
		cpSync(join(root, file), join(copy, file));
	}
	expect(hashWith()).toBe(unchanged);
});

test("another target builds the engine again", { timeout: TIME_LIMIT }, () => {
	const named = hashWith({ MERGEMAP_ENGINE_TARGET: "aarch64-apple-darwin" });
	// With no target named, the build takes the machine's own.
	const otherMachine = hashWith({
		npm_config_user_agent: "pnpm/1.0.0 npm/? node/v1.0.0 darwin arm64",
	});
	expect(new Set([unchanged, named, otherMachine]).size).toBe(3);
});

test("another profile builds the engine again", { timeout: TIME_LIMIT }, () => {
	expect(hashWith({ MERGEMAP_ENGINE_PROFILE: "dev" })).not.toBe(unchanged);
});

test("a change outside them keeps the engine", { timeout: TIME_LIMIT }, () => {
	for (const file of ["packages/contracts/src/index.ts", "packages/analyzer/src/analyze.ts"]) {
		appendFileSync(join(copy, file), "// changed\n");
	}
	expect(hashWith()).toBe(unchanged);
});
