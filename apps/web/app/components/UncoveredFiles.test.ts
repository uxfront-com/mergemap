import { createPinia } from "pinia";
import { expect, test } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";

import type { TreeGroup } from "../review/navigator";
import UncoveredFiles from "./UncoveredFiles.vue";

/** What the section says of this many files with no owner. */
async function sentence(count: number, hasPaths: boolean, isReadOnly: boolean): Promise<string> {
	const fileIds = Array.from({ length: count }, (_, index) => `file_${index}`);
	const groups: Array<TreeGroup> = [
		{ kind: "none", id: "none", name: "No owner", fileIds, groups: [] },
	];
	const html = await renderToString(
		createSSRApp({
			render: () =>
				h(UncoveredFiles, {
					groups,
					// A filter hides the rest, and the sentence still counts every file.
					shown: [{ ...groups[0], fileIds: fileIds.slice(0, 1) } as TreeGroup],
					hasPaths,
					isReadOnly,
					scope: "file",
					isSearching: true,
					countOf: (group: TreeGroup) => `0 of ${group.fileIds.length}`,
					describe: (name: string) => ({ name, isMarked: false, findings: 0 }),
				}),
		}).use(createPinia()),
	);
	expect(html).toContain(`0 of ${count}<`);
	return /<p>(.*?)<\/p>/.exec(html)?.[1] ?? "";
}

test.each([
	[338, true, false, "No route covers these 338 files, so review them here, by owner."],
	[1, true, false, "No route covers this file, so review it here, by owner."],
	[1200, false, false, "This review has no route, so review all 1,200 files here, by owner."],
	[1, false, false, "This review has no route, so review its one file here, by owner."],
])("uncovered: C6 %i files, with paths %s, are asked to be reviewed", async (...row) => {
	const [count, hasPaths, isReadOnly, words] = row;
	expect(await sentence(count, hasPaths, isReadOnly)).toBe(words);
});

test.each([
	[338, true, "No route covers these 338 files, so they're listed here, by owner."],
	[1, true, "No route covers this file, so it's listed here, by owner."],
	[7, false, "No route is known in this comparison, so all 7 files are listed here, by owner."],
	[1, false, "No route is known in this comparison, so its one file is listed here, by owner."],
])(
	"uncovered: C6 %i files of a read-only comparison, with paths %s, are only listed",
	async (count, hasPaths, words) => {
		expect((await sentence(count, hasPaths, true)).replaceAll("&#39;", "'")).toBe(words);
	},
);
