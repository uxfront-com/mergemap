import { defineConfig } from "vitest/config";

// The root suite holds only the checks on the repository itself. Each package runs its own tests.
export default defineConfig({
	test: {
		include: ["tests/**/*.test.ts"],
	},
});
