import base from "@uxfront/oxfmt-config";
import { defineConfig } from "oxfmt";

export default defineConfig({
	...base,
	// The licence texts stay as their authors published them.
	ignorePatterns: [...(base.ignorePatterns ?? []), "LICENSES/"],
});
