import base from "@uxfront/oxfmt-config";
import { defineConfig } from "oxfmt";

export default defineConfig({
	...base,
	// The licence texts stay as their authors published them, and a fixture's source text is the
	// bytes of a blob.
	ignorePatterns: [...(base.ignorePatterns ?? []), "LICENSES/", "fixtures/**/source/"],
});
