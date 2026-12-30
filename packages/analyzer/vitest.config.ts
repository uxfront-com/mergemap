import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		// Each test starts processes of its own, which a busy machine can make slow.
		testTimeout: 60_000,
	},
});
