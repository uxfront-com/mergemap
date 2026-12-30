import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { defaultClientConditions } from "vite";
import type { Plugin } from "vite";

const inklineBuild = fileURLToPath(new URL("../.inkline/dist/index.js", import.meta.url));

/**
 * Picks what `@mergemap/ui` resolves its controls to, from `MERGEMAP_UI`: `native`, the default, or
 * `inkline`. An app that imports the package adds it to its Vite plugins.
 */
export function mergemapUi(): Plugin {
	return {
		name: "mergemap-ui",
		config() {
			const implementation = process.env.MERGEMAP_UI || "native";
			if (implementation !== "native" && implementation !== "inkline") {
				throw new Error(`MERGEMAP_UI is "${implementation}". Set it to "native" or "inkline".`);
			}
			if (implementation === "native") {
				return { resolve: { dedupe: ["vue"] } };
			}
			if (!existsSync(inklineBuild)) {
				throw new Error(
					"MERGEMAP_UI is `inkline`, and Inkline isn't installed. Run `pnpm --filter @mergemap/ui run inkline` first.",
				);
			}
			return {
				resolve: { dedupe: ["vue"], conditions: ["inkline", ...defaultClientConditions] },
			};
		},
	};
}
