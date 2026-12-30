/// <reference types="vite/client" />

/** The text of each file of `scale/anchors`, by its path from the fixture's folder, after `./`. */
export const files = import.meta.glob<string>(["./**/*", "!./expected.json"], {
	base: "../../../../fixtures/scale/anchors",
	query: "?raw",
	import: "default",
	eager: true,
});
