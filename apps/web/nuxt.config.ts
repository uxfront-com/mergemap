import { mergemapUi } from "@mergemap/ui/vite";
import { defineNuxtConfig } from "nuxt/config";

export default defineNuxtConfig({
	compatibilityDate: "2026-12-01",
	ssr: false,
	telemetry: false,
	devtools: { enabled: false },
	// The boundary test reads import statements, so an automatic import would hide from it.
	imports: { autoImport: false },
	components: false,
	app: {
		head: {
			title: "Mergemap",
			htmlAttrs: { lang: "en", "data-theme": "dark" },
			// The command that serves a live review writes `local` here, and the hosted service writes
			// `hosted`. See `app/plugins/provider.ts`.
			meta: [{ name: "mergemap-provider", content: "recorded" }],
		},
	},
	vite: { plugins: [mergemapUi()] },
	// The boundary test reads the built source maps.
	sourcemap: { client: true, server: false },
	nitro: {
		preset: "static",
		output: { dir: "dist", publicDir: "dist/public" },
	},
	// The development server empties its output folder, and would take the last build with it.
	$development: {
		nitro: { output: { dir: ".nuxt/output", publicDir: ".nuxt/output/public" } },
	},
});
