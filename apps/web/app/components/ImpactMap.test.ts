import type { SnapshotManifest } from "@mergemap/contracts";
import { createPinia } from "pinia";
import { beforeEach, expect, test, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";

import { madeUpReview } from "../review/test-support";
import ImpactMap from "./ImpactMap.vue";

// What the map says before a browser draws it. The rest needs one, and is in `tests/e2e/`.

const drawing = "Drawing the map…";
const onlyTests = "This change only touches test files, and the map hides them.";
const isATest = "a.test.ts is a test, and the map hides tests.";

const { manifest } = madeUpReview();
/** The made-up review with these files alone, where `file_a` is a test. */
const reviewOf = (...fileIds: Array<string>): SnapshotManifest => ({
	...manifest,
	files: manifest.files.flatMap((file) =>
		fileIds.includes(file.fileId)
			? [file.fileId === "file_a" ? { ...file, newPath: "a.test.ts" } : file]
			: [],
	),
});

beforeEach(() => {
	vi.stubGlobal("ResizeObserver", class {});
	return () => vi.unstubAllGlobals();
});

const htmlOf = (props: InstanceType<typeof ImpactMap>["$props"]): Promise<string> =>
	renderToString(createSSRApp(ImpactMap, { ...props }).use(createPinia()));

test.each([
	["nothing hidden", reviewOf("file_shared"), {}, drawing],
	["no file at all", reviewOf(), {}, drawing],
	["tests alone", reviewOf("file_a"), {}, onlyTests],
	["a hidden test open", reviewOf("file_a", "file_shared"), { selectedFileId: "file_a" }, isATest],
	[
		"an area selected in place of a hidden test",
		reviewOf("file_a", "file_shared"),
		{ selectedFileId: "file_a", selectedAreaId: "sub_1" },
		drawing,
	],
])("the first status of a map with %s is its last, or says it's drawing", async (...given) => {
	const [, review, selected, said] = given;
	const html = await htmlOf({ manifest: review, ...selected });

	expect([drawing, onlyTests, isATest].filter((text) => html.includes(text))).toEqual([said]);
});

test("the map offers to show the tests only where a review has one", async () => {
	expect(await htmlOf({ manifest: reviewOf("file_shared") })).not.toContain("Show test files");
	expect(await htmlOf({ manifest: reviewOf("file_a", "file_shared") })).toContain(
		"Show test files",
	);
});
