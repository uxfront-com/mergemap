import { existsSync } from "node:fs";

import { resolveConfig } from "vite";
import { afterEach, expect, test, vi } from "vitest";

import { mergemapUi } from "./vite";

vi.mock("node:fs", { spy: true });

afterEach(() => {
	vi.unstubAllEnvs();
	vi.mocked(existsSync).mockReset();
});

/** How a build resolves imports, with `MERGEMAP_UI` set to this value. */
async function resolution(implementation: string, installed = true) {
	vi.stubEnv("MERGEMAP_UI", implementation);
	vi.mocked(existsSync).mockReturnValue(installed);
	const config = await resolveConfig({ configFile: false, plugins: [mergemapUi()] }, "build");
	return config.resolve;
}

/** The conditions a build resolves imports under. */
const conditions = async (implementation: string, installed?: boolean): Promise<Array<string>> =>
	(await resolution(implementation, installed)).conditions;

test("vite: a build is native unless it asks for Inkline", async () => {
	expect(await conditions("")).not.toContain("inkline");
	expect(await conditions("native")).not.toContain("inkline");
	expect(await conditions("inkline")).toEqual(["inkline", ...(await conditions("native"))]);
});

test("vite: a build that asks for Inkline before it's installed names the command to run", async () => {
	await expect(conditions("inkline", false)).rejects.toThrow(
		"pnpm --filter @mergemap/ui run inkline",
	);
});

test("vite: any other value stops the build and names the two it can take", async () => {
	await expect(conditions("Inkline")).rejects.toThrow('Set it to "native" or "inkline"');
});

// Two copies of Vue would leave a control outside the app's reactivity.
test.each(["native", "inkline"])("vite: a build on %s holds one Vue", async (implementation) => {
	expect((await resolution(implementation)).dedupe).toContain("vue");
});
