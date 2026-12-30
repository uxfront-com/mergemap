import vue from "@vitejs/plugin-vue";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import { mergemapUi } from "./src/vite.ts";

export default defineConfig({
	test: {
		projects: [
			{ test: { name: "unit", include: ["src/**/*.test.ts", "tests/{tokens,contrast}.test.ts"] } },
			{
				plugins: [vue(), mergemapUi()],
				// Found up front, so Vite doesn't reload the page in the middle of a test.
				optimizeDeps: { include: ["vue", "axe-core"] },
				test: {
					name: `controls-${process.env.MERGEMAP_UI || "native"}`,
					include: ["tests/controls.test.ts"],
					browser: {
						enabled: true,
						headless: true,
						provider: playwright({ contextOptions: { reducedMotion: "reduce" } }),
						instances: [{ browser: "chromium" }],
					},
				},
			},
		],
	},
});
