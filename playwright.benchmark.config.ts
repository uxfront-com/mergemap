import { defineConfig } from "@playwright/test";

import browserTests from "./playwright.config";
import { routeBudgets } from "./tests/benchmark/budgets";
import type { RouteOptions } from "./tests/benchmark/route";

// The built app and its server are the browser tests' own. The development server isn't started.
const baseURL = browserTests.projects?.find(({ name }) => name === "built")?.use?.baseURL;
const servers = [browserTests.webServer ?? []].flat().filter(({ url }) => url === baseURL);
if (baseURL === undefined || servers.length !== 1) {
	throw new Error("playwright.config.ts has no server for its project `built`.");
}

/** Far past every budget, so a slow result fails on its budget, which says what was slow. */
const TEST_TIMEOUT = 600_000;
const route = /the route/;

export default defineConfig<RouteOptions>({
	testDir: "tests/benchmark",
	// One test at a time, and no second try, since a retry would hide a slow result.
	workers: 1,
	retries: 0,
	timeout: TEST_TIMEOUT,
	forbidOnly: process.env.CI !== undefined,
	reporter: "list",
	use: {
		baseURL,
		viewport: { width: 1440, height: 900 },
		deviceScaleFactor: 2,
		launchOptions: {
			args: [
				// With the limit on, every frame reads 16.7 ms until the work takes longer than that.
				"--disable-frame-rate-limit",
				"--disable-gpu-vsync",
				// Without it, Chrome rounds the memory it reports.
				"--enable-precise-memory-info",
			],
		},
	},
	projects: [
		{ name: "desktop", grep: route, use: { channel: "chrome", budgets: routeBudgets.desktop } },
		{
			name: "constrained",
			grep: route,
			use: { channel: "chrome", slowdown: 4, budgets: routeBudgets.constrained },
		},
		// Playwright's own browser, so an update of Chrome never moves a result.
		{ name: "ci", use: { budgets: routeBudgets.ci } },
	],
	webServer: servers,
});
