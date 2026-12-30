import { once } from "node:events";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";

import { defineConfig } from "@playwright/test";

/** A port nothing listens on, since other checkouts on the same machine may run these tests too. */
async function freePort(): Promise<string> {
	const server = createServer().listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	server.close();
	return String(port);
}

// Each worker reads this file again, so the first read keeps its ports in the environment.
process.env.MERGEMAP_BUILT_PORT ??= await freePort();
process.env.MERGEMAP_DEV_PORT ??= await freePort();
const built = `http://127.0.0.1:${process.env.MERGEMAP_BUILT_PORT}`;
const dev = `http://127.0.0.1:${process.env.MERGEMAP_DEV_PORT}`;

/** Opens a review on the development server as well, which reads `fixtures/` by another route. */
const everyServer = /no request to another origin/;
/** What runs on the built `mergemap` command instead of a server from here. */
const command = "cli.spec.ts";

export default defineConfig({
	testDir: "tests/e2e",
	fullyParallel: true,
	forbidOnly: process.env.CI !== undefined,
	reporter: "list",
	projects: [
		{ name: "built", use: { baseURL: built }, testIgnore: command },
		{ name: "dev", use: { baseURL: dev }, testIgnore: command, grep: everyServer },
		// Each test starts the built command, which has a server of its own.
		{ name: "cli", testMatch: command },
	],
	webServer: [
		{
			// Serves `index.html` for any path with no file, as a host of the built app has to.
			command: `pnpm exec vite preview --outDir dist/public --host 127.0.0.1 --strictPort --port ${process.env.MERGEMAP_BUILT_PORT}`,
			cwd: "apps/web",
			url: built,
		},
		{
			command: `pnpm exec nuxt dev --host 127.0.0.1 --port ${process.env.MERGEMAP_DEV_PORT}`,
			cwd: "apps/web",
			url: dev,
			// A long temporary folder makes the path of Nitro's socket longer than a system allows.
			env: { NITRO_NO_UNIX_SOCKET: "1" },
		},
	],
});
