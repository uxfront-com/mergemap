import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// A test can start dozens of `git` processes, which a busy machine can make slow.
		testTimeout: 30_000,
	},
});
