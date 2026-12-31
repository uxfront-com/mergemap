import { defineConfig } from "@playwright/test";

// Each run starts the built command and a browser of its own, so there is no server and no
// project's browser to set up.
export default defineConfig({
	testDir: "tests/cold-start",
	workers: 1,
	// A second try would hide a run that failed.
	retries: 0,
	// Each wait of a run and of a sign-in ends by itself, and there can be any number of runs.
	timeout: 0,
	reporter: "list",
});
