import base from "@uxfront/oxlint-config/vue";
import { defineConfig } from "oxlint";

export default defineConfig({
	extends: [base],
	// oxlint reads these two only from the root config, so they're restated here.
	env: base.env,
	// A fixture's source text is data: the bytes of a blob, in a project that isn't this one.
	// The generated validators are Ajv's output as it writes it, which no style rule fits.
	ignorePatterns: [
		...base.ignorePatterns,
		"fixtures/**/source/",
		"packages/contracts/src/validators.generated.js",
	],
});
