import { defineConfig } from "vitest/config";

// The root suite holds the checks on the repository itself, and the two suites that run several
// packages over `fixtures/`. Each package runs its own tests.
export default defineConfig({
	test: {
		include: ["tests/**/*.test.ts"],
	},
});
