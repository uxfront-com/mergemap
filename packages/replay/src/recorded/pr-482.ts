/// <reference types="vite/client" />

/** The text of each file of `pr-482`, by its path from the fixture's folder, after `./`. */
export const files = import.meta.glob<string>(["./**/*", "!./expected.json"], {
	base: "../../../../fixtures/pr-482",
	query: "?raw",
	import: "default",
	eager: true,
});
