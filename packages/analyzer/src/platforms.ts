import { join } from "node:path";

// The build script loads this file with plain Node, so it imports only Node's own modules.

/** The Rust target of each platform the engine is built for, by Node's names for it. */
export const platforms = {
	"darwin-arm64": "aarch64-apple-darwin",
	"darwin-x64": "x86_64-apple-darwin",
	"linux-arm64": "aarch64-unknown-linux-gnu",
	"linux-x64": "x86_64-unknown-linux-gnu",
} as const;

/** The Rust target of a platform, or nothing when it has no engine. */
export const targetOf = (platform: string): string | undefined =>
	Object.entries(platforms).find(([name]) => name === platform)?.[1];

/** The platform this process runs on. */
export const thisPlatform = `${process.platform}-${process.arch}`;

/** The folder the build writes to. */
export const outputFolder = join(import.meta.dirname, "../dist");

/** Where the engine for a Rust target is, once it's built. */
export const enginePath = (target: string, folder = outputFolder): string =>
	join(folder, target, "mergemap-engine");
