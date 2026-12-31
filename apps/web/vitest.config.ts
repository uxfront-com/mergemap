import { mergemapUi } from "@mergemap/ui/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

// Nuxt builds the app, and the tests run without it. A test that renders a component needs these.
export default defineConfig({ plugins: [vue(), mergemapUi()] });
