import { defineConfig } from "vitest/config";

// The root suite holds the checks on the repository itself, and the suites that run the
// packages over `fixtures/`. Each package runs its own tests.
export default defineConfig({
	test: {
		include: ["tests/**/*.test.ts"],
		// A boundary case copies the repository and checks the copy twice, which can pass Vitest's
		// default of 5 seconds on a busy machine.
		testTimeout: 30_000,
	},
});
