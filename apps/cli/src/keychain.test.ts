import { inspect } from "node:util";

import { temporaryFolder } from "@mergemap/git/test-support";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { findKeychain } from "./keychain";
import { makeKeychain, refuseRealKeychain } from "./test-support";
import type { FakeKeychain } from "./test-support";

let fake: FakeKeychain;
let said: Array<string>;

function usePath(path: string): void {
	refuseRealKeychain(path, fake);
	vi.stubEnv("PATH", path);
}

beforeEach(() => {
	fake = makeKeychain();
	said = [];
	usePath(fake.bin);
});
afterEach(() => {
	vi.unstubAllEnvs();
});

const find = (platform: NodeJS.Platform) => findKeychain((line) => said.push(line), platform);
const never = new AbortController().signal;
const item = { service: "https://mergemap.example", credentialId: "id-1" };
const other = { ...item, credentialId: "id-2" };
const secret = "marked-._~+/=1";

const platforms = [
	["darwin", "security"],
	["linux", "secret-tool"],
] as const;

test.each(platforms)(
	"C6: on %s, %s takes the secret on its standard input alone",
	async (platform, program) => {
		const keychain = await find(platform);
		await keychain.save(item, secret, never);
		await keychain.save(other, "another", never);

		expect(await keychain.read(item)).toBe(secret);
		await keychain.remove(other);
		expect(await keychain.read(other)).toBeUndefined();
		expect(fake.secrets()).toEqual([secret]);
		await keychain.save(item, "replaced", never);
		expect(await keychain.read(item)).toBe("replaced");
		await keychain.remove(item);
		await keychain.remove(item);

		const calls = fake.calls();
		expect(fake.secrets()).toEqual([]);
		expect(new Set(calls.map((call) => call.program))).toEqual(new Set([program]));
		expect(calls.filter(({ input }) => input.includes(secret))).toHaveLength(1);
		expect(JSON.stringify(calls.map(({ args }) => args))).not.toContain(secret);
	},
);

test.each(platforms)(
	"C7: on %s, a %s that fails is named, and what it printed isn't repeated",
	async (platform, program) => {
		const keychain = await find(platform);
		await keychain.check(item.service, never);
		expect(fake.secrets()).toEqual([]);
		fake.setMode("fail");

		await expect(keychain.check(item.service, never)).rejects.toThrow(`\`${program}\` failed`);
		const failure = await keychain.save(item, secret, never).catch((error: unknown) => error);
		expect(failure).toMatchObject({ name: "CommandError" });
		// As `MERGEMAP_DEBUG=1` prints it, with every cause.
		expect(inspect(failure)).not.toContain(secret);
		await expect(keychain.read(item)).rejects.toThrow(`\`${program}\` failed`);
		await expect(keychain.remove(item)).rejects.toThrow(`\`${program}\` failed`);
	},
);

test.each(platforms)(
	"C7: on %s, a trial that can't be read back leaves nothing behind",
	async (platform) => {
		fake.setMode("fail-read");
		await expect((await find(platform)).check(item.service, never)).rejects.toThrow("read from");
		expect(fake.calls().some(({ input }) => input !== "")).toBe(true);
		expect(fake.secrets()).toEqual([]);
	},
);

test.each(platforms)("C7: on %s, a missing %s is named", async (platform, program) => {
	usePath(temporaryFolder());
	await expect(find(platform)).rejects.toThrow(`can't find its program \`${program}\``);
});

test("C7: a platform with no keychain that Mergemap knows is refused", async () => {
	await expect(find("win32")).rejects.toThrow("macOS and Linux only");
});

test("C5: a keychain that waits for a person says so, and Ctrl+C ends the wait", async () => {
	fake.setMode("hang");
	const keychain = await find("darwin");
	const controller = new AbortController();
	const reading = keychain.read(item, controller.signal);
	reading.catch(() => {});
	await vi.waitFor(() => expect(said).toEqual([expect.stringContaining("Waiting for")]), 5000);

	controller.abort();

	await expect(reading).rejects.toThrow("`security` failed");
});
