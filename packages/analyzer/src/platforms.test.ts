import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { findEngine } from "./analyze";
import { enginePath, platforms } from "./platforms";
import { temporaryFolder } from "./test-support";

describe("the platform", () => {
	let temporary: ReturnType<typeof temporaryFolder>;
	beforeEach(() => {
		temporary = temporaryFolder();
	});
	afterEach(() => temporary.remove());

	test.each([
		["darwin-arm64", "aarch64-apple-darwin"],
		["darwin-x64", "x86_64-apple-darwin"],
		["linux-arm64", "aarch64-unknown-linux-gnu"],
		["linux-x64", "x86_64-unknown-linux-gnu"],
	])("%s has an engine of its own", (platform, target) => {
		// Every engine is there, so finding another platform's would show.
		for (const each of Object.values(platforms)) {
			const file = enginePath(each, temporary.folder);
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, "");
			chmodSync(file, 0o755);
		}
		expect(findEngine(platform, temporary.folder)).toEqual({
			file: `${temporary.folder}/${target}/mergemap-engine`,
			args: [],
		});
	});

	test("win32-x64 isn't supported", () => {
		expect(() => findEngine("win32-x64", temporary.folder)).toThrow(
			expect.objectContaining({
				code: "unsupported-platform",
				message:
					"Mergemap has no engine for win32-x64. It runs on darwin-arm64, darwin-x64, linux-arm64, linux-x64.",
			}),
		);
	});

	test("without a built engine says how to get it", () => {
		expect(() => findEngine("linux-x64", temporary.folder)).toThrow(
			expect.objectContaining({
				code: "engine-missing",
				message: expect.stringMatching(/linux-x64.*`pnpm run build`/),
			}),
		);
	});
});
