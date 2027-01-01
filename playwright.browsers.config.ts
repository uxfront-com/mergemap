import { defineConfig } from "@playwright/test";

import config from "./playwright.config";

const [built] = config.projects ?? [];
const servers = [config.webServer ?? []].flat();

/**
 * The reader's own tests in the engines of Safari and Firefox, on the built app. The gate runs them
 * in Chromium alone, and CI's `Browsers` job runs these.
 */
export default defineConfig({
	...config,
	// Firefox stalls on some machines with four pages or more open at once.
	workers: 2,
	projects: (["webkit", "firefox"] as const).flatMap((browserName) => [
		{
			name: `${browserName} small screens`,
			testMatch: "small-screens.spec.ts",
			use: { ...built?.use, browserName },
		},
		{
			name: `${browserName} journeys`,
			testMatch: "review-changes.spec.ts",
			grep: /C22/,
			use: { ...built?.use, browserName },
		},
		{
			// Each engine has its own IndexedDB, and unsent work rests on it.
			name: `${browserName} unsent work`,
			testMatch: "hosted-review.spec.ts",
			grep: /C8 /,
			use: { ...built?.use, browserName },
		},
		{
			// The focus, a selection and a scroll that's corrected are each engine's own.
			name: `${browserName} long lists`,
			testMatch: "long-lists.spec.ts",
			grep: /long: /,
			use: { ...built?.use, browserName },
		},
	]),
	// The first one serves the built app, and nothing here opens the development server.
	webServer: servers.slice(0, 1),
});
