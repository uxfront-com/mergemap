import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

import { mergemapUi } from "./src/vite.ts";

export default defineConfig({
	plugins: [vue(), mergemapUi()],
	build: {
		lib: { entry: "src/index.ts", formats: ["es"], fileName: "index", cssFileName: "index" },
		rolldownOptions: { external: ["vue"] },
		sourcemap: true,
	},
});
