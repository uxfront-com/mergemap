import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { madeUpCommand } from "../../apps/web/app/review/live-support";
import { madeUpReview } from "../../packages/api/src/made-up-review";
import type { MemoryReview } from "../../packages/api/src/memory-host";
import type {
	Anchor,
	BehaviorChange,
	Evidence,
	FilePatch,
	SnapshotManifest,
} from "../../packages/contracts/src";
import { contextDigest, filePatch } from "../../packages/review/src";
import { reviewOf } from "../../packages/terrain/src/test-support";
import { tabKey } from "./keyboard";

// A diff of 50,000 lines and a tree of 3,250 files, both made up, on a made-up command.

const made = await madeUpReview();
const HALF = 25_000;
/** The file with the long diff, and the one after it. */
const LONG = "a0-00";
const NEXT = "a0-01";
const phone = { width: 390, height: 844 };
const widths = [
	["a wide page", { width: 1440, height: 900 }],
	["a phone", phone],
] as const;

const oldBlob = "d".repeat(40);
const newBlob = "e".repeat(40);
/** Every 7th line wraps, so the lines differ in height. */
const linesOf = (side: string): Array<string> =>
	Array.from({ length: HALF }, (_, index) => {
		const wrapped = index % 7 === 3 ? `, "${"long words ".repeat(25)}"` : "";
		return `const ${side}${index + 1} = compute(${index + 1}${wrapped});\n`;
	});
const oldLines = linesOf("old");
const newLines = linesOf("new");
const texts = {
	[oldBlob]: oldLines.join(""),
	[newBlob]: newLines.join(""),
	["1".repeat(40)]: "a\n",
	["2".repeat(40)]: "b\n",
};

/** Findings of different heights, close to each other. Nothing in them takes the focus. */
const noted = [9650, 9700, 9777, 9850, 9930, 9960];

async function anchorAt(line: number): Promise<Anchor> {
	return {
		comparisonId: made.manifest.comparison.id,
		fileId: LONG,
		blob: newBlob,
		state: "current",
		target: {
			kind: "lines",
			side: "new",
			startLine: line,
			endLine: line,
			contextDigest: await contextDigest(newLines, line, line),
		},
	};
}

/** A statement on the long diff's file, with a link to one of its lines. */
const statement: BehaviorChange = {
	id: "bc_long",
	entity: { kind: "file", id: LONG },
	sectionId: "section",
	baseText: "It counts.",
	proposedText: "It counts further.",
	origin: "authored",
	evidenceIds: [],
	verification: "unverified",
	anchors: [await anchorAt(15_000)],
};
const text = (blob: string) => Promise.resolve(texts[blob]);

/** A review whose systems each have as many subsystems of 5 files. Its first file has the long diff. */
async function longReview(systems: number, subsystems: number): Promise<MemoryReview> {
	const [finding] = made.evidence;
	if (finding === undefined) {
		throw new Error("The made-up review has no finding.");
	}
	const large = reviewOf(
		...Array.from({ length: systems }, () => Array.from({ length: subsystems }, () => 5)),
	);
	const files: SnapshotManifest["files"] = large.files.map((file) =>
		file.fileId === LONG ? { ...file, oldBlob, newBlob } : file,
	);
	const evidence = await Promise.all(
		noted.map(async (line, index): Promise<Evidence> => ({
			...finding,
			id: `ev_${line}`,
			summary: "A finding that takes room. ".repeat(1 + index * 5),
			anchors: [await anchorAt(line)],
		})),
	);
	const manifest: SnapshotManifest = {
		...made.manifest,
		systems: large.systems,
		subsystems: large.subsystems,
		files,
		unchangedFiles: [],
		evidenceIds: evidence.map(({ id }) => id),
	};
	const patches = await Promise.all(
		files.slice(0, 2).map((file) => filePatch(file, manifest.comparison.id, { text })),
	);
	return { ...made, manifest, patches, evidence, texts };
}

async function serve(page: Page, review: MemoryReview): Promise<void> {
	const command = await madeUpCommand(review);
	await page.route("**/*", async (route) => {
		const request = route.request();
		const { pathname, search } = new URL(request.url());
		if (request.isNavigationRequest()) {
			const response = await route.fetch();
			const body = (await response.text()).replace('content="recorded"', 'content="local"');
			await route.fulfill({ response, body });
		} else if (pathname.startsWith("/api/")) {
			const answer = await command.fetchAs("user_1")(`${pathname}${search}`, {
				method: request.method(),
				headers: { "content-type": request.headers()["content-type"] ?? "" },
				body: request.postData() ?? undefined,
			});
			// The made-up command has no statement of its own.
			const body = (await answer.text()).replace(
				'"behaviorChanges":[]',
				`"behaviorChanges":${JSON.stringify([statement])}`,
			);
			await route.fulfill({ status: answer.status, contentType: "application/json", body });
		} else {
			await route.continue();
		}
	});
}

const code = (page: Page) => page.getByRole("region", { name: "Code diff" });
const line = (page: Page, name: string) => code(page).locator(`tr[data-line~="${name}"]`);
const comment = (page: Page, name: string) => line(page, name).locator(".code-comment");
const navigator = (page: Page) => page.getByRole("navigation", { name: "Review navigator" });
const row = (page: Page, key: string) => page.locator(`[data-key="${key}"]`);
const find = (page: Page) => page.getByRole("searchbox", { name: "Find in this diff" });
/** Two frames, so what follows a scroll is done and drawn. */
const settle = (page: Page) =>
	page.evaluate(
		() =>
			new Promise((done) => {
				requestAnimationFrame(() => requestAnimationFrame(done));
			}),
	);
/** Scrolls the part that holds a list, which is the page itself on a phone. */
async function scrollTo(list: Locator, top: number): Promise<void> {
	await list.evaluate((element, to) => {
		const scrolls = getComputedStyle(element).overflowY !== "visible";
		(scrolls ? element : document.documentElement).scrollTo({ top: to, behavior: "instant" });
	}, top);
	await settle(list.page());
}
const reader = (page: Page) => page.locator(".reader");

async function openDiff(page: Page, query = ""): Promise<void> {
	await serve(page, await longReview(2, 2));
	await page.goto(`/reviews/rev_1/review-changes?view=tree&file=${LONG}${query}`);
	// Not `toBeVisible`, which works out a name for every row when it has to wait.
	await code(page).locator("tr[data-line]").first().waitFor();
	await settle(page);
}
async function openTree(page: Page): Promise<void> {
	await serve(page, await longReview(10, 65));
	await page.goto(`/reviews/rev_1/review-changes?view=tree&file=${NEXT}`);
	await code(page).locator("tr[data-line]").first().waitFor();
	if (page.viewportSize()?.width === phone.width) {
		await page.getByRole("button", { name: "Show the navigator" }).click();
	}
	await page.getByRole("treeitem").first().waitFor();
	await settle(page);
}

/** Puts this many short lines in place of the open diff's. */
const setLines = (page: Page, count: number): Promise<void> =>
	page.evaluate((all) => {
		const store: unknown = window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("patch");
		const patches = store as { state: { status: "ready"; patch: FilePatch } };
		const lines = Array.from({ length: all }, (_, index) => ({
			kind: "added" as const,
			text: `${index}\n`,
		}));
		const content = { kind: "hunks" as const, hunks: [{ oldStart: 1, newStart: 1, lines }] };
		patches.state = { status: "ready", patch: { ...patches.state.patch, content } };
	}, count);

test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

for (const [size, viewport] of widths) {
	test.describe(`on ${size}`, () => {
		test.use({ viewport });
		test("long: C5 a line keeps the focus out of view, and an arrow goes on from it", async ({
			page,
		}) => {
			await openDiff(page);
			await comment(page, "old-10").focus();
			await scrollTo(reader(page), 600_000);
			await expect(comment(page, "old-10")).toBeFocused();
			await expect(line(page, "old-10")).not.toBeInViewport();
			await page.keyboard.press("ArrowDown");
			await expect(comment(page, "old-11")).toBeFocused();
			await expect(line(page, "old-11")).toBeInViewport();
		});
		test("long: C5 a row of Tree does too", async ({ page }) => {
			await openTree(page);
			await row(page, `file ${NEXT}`).focus();
			await scrollTo(page.locator(".navigator-list"), 60_000);
			await expect(row(page, `file ${NEXT}`)).toBeFocused();
			await expect(row(page, `file ${NEXT}`)).not.toBeInViewport();
			await page.keyboard.press("ArrowDown");
			await expect(row(page, "file a0-02")).toBeFocused();
			await expect(row(page, "file a0-02")).toBeInViewport();
		});
		test("long: C10 a line in view moves with the scroll and by nothing else", async ({ page }) => {
			await openDiff(page, "&line=new-10000");
			await expect(line(page, "new-10000")).toBeInViewport();
			await settle(page);
			const { shift, seen } = await reader(page).evaluate(async (element) => {
				const scrolls = getComputedStyle(element).overflowY !== "visible";
				const scroller = scrolls ? element : document.documentElement;
				const notes = new Set<string>();
				let most = 0;
				const up = Array.from({ length: scrolls ? 90 : 125 }, () => -170);
				for (const by of [...up, ...up.map((step) => -step)]) {
					for (const note of document.querySelectorAll<HTMLElement>(".code .evidence-note")) {
						notes.add(note.dataset.evidence ?? "");
					}
					// One that stays in view both ways.
					const held = [...document.querySelectorAll("tr[data-line]")].find(
						(each) => each.getBoundingClientRect().top > (scrolls ? 560 : 350),
					);
					scroller.scrollTop += by;
					const moved = held?.getBoundingClientRect().top ?? Number.NaN;
					await new Promise((done) => {
						requestAnimationFrame(() => requestAnimationFrame(done));
					});
					const now = held?.isConnected ? held.getBoundingClientRect().top : Number.NaN;
					most = Math.max(most, Math.abs(now - moved));
				}
				return { shift: most, seen: notes.size };
			});
			expect(seen).toBe(noted.length);
			expect(shift).toBeLessThanOrEqual(1);
		});
		test("long: turning the pages on and off keeps the line that's read", async ({ page }) => {
			await openDiff(page, "&line=new-10000");
			await expect(line(page, "new-10000")).toBeInViewport();
			await settle(page);
			const toggle = code(page).getByRole("button", { name: "Show in pages" });
			for (const pressed of ["true", "false"]) {
				await toggle.focus();
				await page.keyboard.press("Enter");
				await expect(toggle).toHaveAttribute("aria-pressed", pressed);
				await settle(page);
				await expect(line(page, "new-10000")).toBeInViewport();
			}
		});
	});
}

test("long: C6 End, Home and the arrows reach both ends of the diff", async ({ page }) => {
	await openDiff(page);
	await comment(page, "old-1").focus();
	for (const [key, name] of [
		["End", `new-${HALF}`],
		["ArrowUp", `new-${HALF - 1}`],
		["Home", "old-1"],
	] as const) {
		await page.keyboard.press(key);
		await expect(comment(page, name)).toBeFocused();
		await expect(line(page, name)).toBeInViewport();
	}
});

test("long: C6 they reach both ends of Tree, and Left goes to the group around", async ({
	page,
}) => {
	await openTree(page);
	await row(page, `file ${NEXT}`).focus();
	for (const [key, name] of [
		["End", "file j64-04"],
		["ArrowLeft", "subsystem j64"],
		["Home", "system a"],
		["ArrowRight", "subsystem a0"],
	] as const) {
		await page.keyboard.press(key);
		await expect(row(page, name)).toBeFocused();
		await expect(row(page, name)).toBeInViewport();
	}
	// A group that closes keeps the focus, whatever comes up from below.
	await page.keyboard.press("ArrowLeft");
	await expect(row(page, "subsystem a0")).toBeFocused();
	await expect(row(page, "subsystem a0")).toHaveAttribute("aria-expanded", "false");
});

test("long: C6 Tab stops at a comment that is far from the line before it, both ways", async ({
	page,
}) => {
	const key = tabKey(page);
	await openDiff(page, "&line=new-20000");
	await comment(page, "new-20000").click();
	await code(page).getByRole("textbox").fill("Far below.");
	await page.getByRole("button", { name: "Add comment", exact: true }).click();
	const remove = code(page).locator("[data-comment]").getByRole("button", { name: "Remove" });
	await expect(remove).toBeVisible();
	await comment(page, "new-20000").focus();
	await page.keyboard.press("Home");
	await expect(comment(page, "old-1")).toBeFocused();
	await page.keyboard.press(key);
	await expect(remove).toBeFocused();
	await scrollTo(reader(page), 0);
	await page.getByRole("button", { name: "Finish review", exact: true }).focus();
	await page.keyboard.press(`Shift+${key}`);
	await expect(remove).toBeFocused();
	await expect(remove).toBeInViewport();
});

test("long: C6 Tab goes through comments far from each other, and C8 an editor between them stays", async ({
	page,
}) => {
	const key = tabKey(page);
	await openDiff(page);
	const goTo = async (text: string) => {
		await find(page).fill(text);
		await find(page).press("Enter");
	};
	for (const number of [5000, 12_000, 20_000]) {
		await goTo(`old${number} `);
		await comment(page, `old-${number}`).click();
		await code(page).getByRole("textbox").fill(`About ${number}.`);
		await page.getByRole("button", { name: "Add comment", exact: true }).click();
		await expect(code(page).getByRole("textbox")).toHaveCount(0);
	}
	const removeOf = (number: number) =>
		code(page)
			.locator("[data-comment]", { hasText: `About ${number}.` })
			.getByRole("button", { name: "Remove" });
	await goTo("old3000 ");
	await comment(page, "old-3000").focus();
	for (const number of [5000, 12_000, 20_000]) {
		await page.keyboard.press(key);
		await expect(removeOf(number)).toBeFocused();
	}
	// The focus stays on the one in the middle, which nothing else would keep on the page.
	await page.keyboard.press(`Shift+${key}`);
	await expect(removeOf(12_000)).toBeFocused();
	await scrollTo(reader(page), 0);
	await expect(removeOf(12_000)).toBeFocused();
	await page.getByRole("button", { name: "Finish review", exact: true }).focus();
	await settle(page);
	await page.keyboard.press(`Shift+${key}`);
	await expect(removeOf(20_000)).toBeFocused();

	await goTo("old12000 ");
	await comment(page, "old-12000").click();
	const box = code(page).getByRole("textbox");
	await box.fill("Why this line?");
	await box.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(4, 8));
	await goTo("new24000 ");
	await expect(line(page, "new-24000")).toBeInViewport();
	await settle(page);
	const cursor = await box.evaluate((area: HTMLTextAreaElement) => [
		area.selectionStart,
		area.selectionEnd,
	]);
	expect(cursor).toEqual([4, 8]);
});

test("long: C6 Tab goes back to the row of Tree it left, wherever Tree is scrolled", async ({
	page,
}) => {
	await openTree(page);
	await row(page, `file ${NEXT}`).focus();
	await page.keyboard.press("End");
	for (let step = 0; step < 60; step += 1) {
		await page.keyboard.press("ArrowUp");
	}
	const left = await page.evaluate(() => document.activeElement?.getAttribute("data-key"));
	await page.getByRole("button", { name: "Finish review", exact: true }).focus();
	await scrollTo(page.locator(".navigator-list"), 0);
	await expect(page.locator("[role=treeitem][tabindex='0']")).toHaveAttribute(
		"data-key",
		left ?? "",
	);
});

for (const height of [720, 900]) {
	test(`long: C6 nothing covers the row of Tree with the focus, at ${height} pixels tall`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1280, height });
		await openTree(page);
		await row(page, `file ${NEXT}`).focus();
		await page.keyboard.press("End");
		for (let step = 0; step < 30; step += 1) {
			await page.keyboard.press("ArrowUp");
		}
		await settle(page);
		const isOnTop = await page.evaluate(() => {
			const focused = document.activeElement;
			const { left, top, bottom } = focused?.getBoundingClientRect() ?? new DOMRect();
			return [top + 2, bottom - 2].every((y) =>
				focused?.contains(document.elementFromPoint(left + 20, y)),
			);
		});
		expect(isOnTop).toBe(true);
	});
}

/** What a copy of the selection gives. */
const copied = (page: Page): Promise<{ text: string; isOurs: boolean }> =>
	page.evaluate(() => {
		// Firefox keeps what a made-up event is given from its reader, so this takes it on the way in.
		let text = "";
		const { setData } = DataTransfer.prototype;
		DataTransfer.prototype.setData = function takeData(type, data) {
			text = data;
			setData.call(this, type, data);
		};
		const event = new ClipboardEvent("copy", {
			bubbles: true,
			cancelable: true,
			clipboardData: new DataTransfer(),
		});
		document.body.dispatchEvent(event);
		DataTransfer.prototype.setData = setData;
		return { text, isOurs: event.defaultPrevented };
	});

test("long: C7 a selection outlasts the scroll, and a copy has each of its lines", async ({
	page,
}) => {
	await openDiff(page);
	const last = await reader(page).evaluate(async (scroller) => {
		const selection = document.getSelection();
		const start = document.querySelector('tr[data-line="old-5"] code')?.firstChild;
		if (!selection || !start) {
			throw new Error("There is no line to select from.");
		}
		selection.setBaseAndExtent(start, 6, start, 8);
		// As a drag does, it moves the far end along with the view.
		for (let step = 0; step < 40; step += 1) {
			scroller.scrollTop += 700;
			await new Promise((done) => {
				requestAnimationFrame(() => requestAnimationFrame(done));
			});
			const { top } = scroller.getBoundingClientRect();
			const seen = [...document.querySelectorAll("tr[data-line]")].find(
				(each) => each.getBoundingClientRect().top > top + 100,
			);
			const end = seen?.querySelector("code")?.firstChild;
			if (end) {
				selection.extend(end, 6);
			}
		}
		const name = selection.focusNode?.parentElement?.closest("tr")?.dataset.line;
		return Number(name?.split("-")[1]);
	});
	expect(last).toBeGreaterThan(500);
	await scrollTo(reader(page), 900_000);
	const { text, isOurs } = await copied(page);
	expect(isOurs).toBe(true);
	const all = oldLines.slice(4, last).map((each) => each.trimEnd());
	expect(text.split("\n")).toEqual([
		all[0]?.slice(6),
		...all.slice(1, -1),
		all.at(-1)?.slice(0, 6),
	]);
});

test("long: C7 a copy of the whole page has every line, and the words around them", async ({
	page,
}) => {
	await openDiff(page);
	await page.evaluate(() => document.getSelection()?.selectAllChildren(document.body));
	const { text } = await copied(page);
	expect(text).toContain([...oldLines, ...newLines].join("").trimEnd());
	expect(text).toContain("Review changes");
	// A button's name isn't always in a copy, since a style can keep it from being selected.
	expect(text.slice(text.lastIndexOf(newLines.at(-1)?.trimEnd() ?? ""))).toContain(
		"0 of 20 reviewed",
	);
});

/** Scrolls through the diff's first part, so many of its rows were measured. */
async function visit(page: Page): Promise<void> {
	for (let top = 0; top < 30_000; top += 600) {
		await scrollTo(reader(page), top);
	}
	await scrollTo(reader(page), 0);
}
const heightOf = (page: Page): Promise<number> =>
	code(page)
		.locator("table.code")
		.evaluate((table) => table.getBoundingClientRect().height);

test("long: C10 another width leaves no height of the old one behind", async ({ page }) => {
	const narrow = { width: 920, height: 720 };
	await openDiff(page);
	await visit(page);
	await page.setViewportSize(narrow);
	await settle(page);
	const resized = await heightOf(page);
	await page.reload();
	await code(page).locator("tr[data-line]").first().waitFor();
	await settle(page);
	expect(Math.abs(resized / (await heightOf(page)) - 1)).toBeLessThan(0.02);
});

test("long: C10 another list leaves no height of the old one behind", async ({ page }) => {
	const showShortLines = async () => {
		await setLines(page, 2 * HALF);
		await settle(page);
		return heightOf(page);
	};
	await openDiff(page);
	const fresh = await showShortLines();
	await page.reload();
	await code(page).locator("tr[data-line]").first().waitFor();
	await settle(page);
	await visit(page);
	expect(Math.abs((await showShortLines()) - fresh)).toBeLessThan(100);
});

test("long: C8 an open editor keeps its text, its cursor and the focus", async ({ page }) => {
	await openDiff(page);
	await comment(page, "old-10").click();
	const box = code(page).getByRole("textbox");
	await box.fill("Why this line?");
	await box.evaluate((area: HTMLTextAreaElement) => area.setSelectionRange(4, 8));
	await scrollTo(reader(page), 700_000);
	await scrollTo(reader(page), 0);
	await expect(box).toBeFocused();
	await expect(box).toHaveValue("Why this line?");
	const now = await box.evaluate((area: HTMLTextAreaElement) => ({
		cursor: [area.selectionStart, area.selectionEnd],
		above: (area.closest("tr")?.previousElementSibling as HTMLElement | null)?.dataset.line,
	}));
	expect(now).toEqual({ cursor: [4, 8], above: "old-10" });
});

for (const [what, query, name] of [
	["the first line", "&line=old-1", "old-1"],
	["a far line", "&line=new-20000", "new-20000"],
	["a finding", "&anchor=ev_9777", "new-9777"],
] as const) {
	test(`long: C9 a link to ${what} shows it, and marks it`, async ({ page }) => {
		await openDiff(page, query);
		await expect(line(page, name)).toHaveAttribute("aria-current", "true");
		await expect(line(page, name)).toBeInViewport();
	});
}

test("long: C9 a statement that's followed leads to its line, with the focus", async ({ page }) => {
	await openDiff(page);
	await page.getByRole("button", { name: /a0-00\.ts, line 15000/ }).click();
	await expect(line(page, "new-15000")).toHaveAttribute("aria-current", "true");
	await expect(line(page, "new-15000")).toBeInViewport();
	await expect(line(page, "new-15000")).toBeFocused();
});

test("long: C11 a statement that's followed opens its line's page", async ({ page }) => {
	await openDiff(page);
	await code(page).getByRole("button", { name: "Show in pages" }).click();
	await page.getByRole("button", { name: /a0-00\.ts, line 15000/ }).click();
	await expect(line(page, "new-15000")).toBeFocused();
	await expect(line(page, "new-15000")).toBeInViewport();
	await expect(code(page)).toContainText("Lines 39,501 to 40,000 of 50,000");
});

/** More rows than a browser can lay out below each other. */
const TOO_MANY = 500_000;
test("long: C11 a diff too tall for a browser has pages from the start", async ({ page }) => {
	await openDiff(page);
	await setLines(page, TOO_MANY);
	await expect(code(page)).toContainText("Too long to show whole");
	await expect(code(page)).toContainText("Lines 1 to 500 of 500,000");
	await comment(page, "new-1").focus();
	await page.keyboard.press("End");
	await expect(comment(page, `new-${TOO_MANY}`)).toBeFocused();
	await expect(line(page, `new-${TOO_MANY}`)).toBeInViewport();
});

for (const [list, open, rows, names, count] of [
	["the diff", openDiff, "Lines", "tr[data-line]", 2 * HALF],
	["Tree", openTree, "Rows", "[role=treeitem]", 3910],
] as const) {
	test(`long: C11 the pages of ${list} hold each row once, by keyboard`, async ({ page }) => {
		test.slow();
		await open(page);
		const region = list === "Tree" ? navigator(page) : code(page);
		await region.getByRole("button", { name: "Show in pages" }).focus();
		await page.keyboard.press("Enter");
		const pages = region.getByRole("navigation", { name: `Pages of ${list}` });
		const next = pages.getByRole("button", { name: "Next page" });
		const seen = new Set<string>();
		let drawn = 0;
		for (let first = 1; first <= count; first += 500) {
			const last = Math.min(count, first + 499);
			const [from, to, all] = [first, last, count].map((number) => number.toLocaleString("en"));
			await expect(pages).toContainText(`${rows} ${from} to ${to} of ${all}`);
			const ids = await region
				.locator(names)
				.evaluateAll((found) =>
					found.map((each) => (each as HTMLElement).dataset.key ?? each.ariaRowIndex ?? ""),
				);
			drawn += ids.length;
			for (const id of ids) {
				seen.add(id);
			}
			if (last < count) {
				await next.focus();
				await page.keyboard.press("Enter");
			}
		}
		expect(drawn).toBe(count);
		expect(seen.size).toBe(count);
		await expect(next).toBeDisabled();
		// The last page takes its button away, so the focus goes to the other one.
		await expect(pages.getByRole("button", { name: "Previous page" })).toBeFocused();
	});
}

test("long: C11 an arrow goes on to the next page, and another page closes the editor", async ({
	page,
}) => {
	await openDiff(page);
	await code(page).getByRole("button", { name: "Show in pages" }).click();
	await comment(page, "old-500").focus();
	await page.keyboard.press("ArrowDown");
	await expect(comment(page, "old-501")).toBeFocused();
	await expect(code(page)).toContainText("Lines 501 to 1,000 of 50,000");
	await comment(page, "old-501").click();
	await code(page).getByRole("textbox").fill("Not done yet.");
	await code(page).getByRole("button", { name: "Next page" }).click();
	await expect(line(page, "old-1001")).toBeInViewport();
	await expect(code(page).getByRole("textbox")).toHaveCount(0);
	await code(page).getByRole("button", { name: "Previous page" }).click();
	await comment(page, "old-501").click();
	await expect(code(page).getByRole("textbox")).toHaveValue("Not done yet.");
});

test("long: C12 each row says its place in the whole list", async ({ page }) => {
	await openDiff(page, "&line=new-20000");
	// The header, each line and each finding is a row.
	await expect(code(page).locator("table.code")).toHaveAttribute(
		"aria-rowcount",
		String(1 + 2 * HALF + noted.length),
	);
	await expect(line(page, "new-20000")).toHaveAttribute(
		"aria-rowindex",
		String(1 + HALF + noted.length + 20_000),
	);
	await expect(row(page, `file ${NEXT}`)).toHaveAttribute("aria-posinset", "2");
	await expect(row(page, `file ${NEXT}`)).toHaveAttribute("aria-setsize", "5");
});

test("long: C17 the browser's shortcut finds text in lines that aren't drawn", async ({ page }) => {
	await openDiff(page);
	await page.keyboard.press("ControlOrMeta+f");
	await expect(find(page)).toBeFocused();
	await page.keyboard.type("COMPUTE(20000)");
	await expect(code(page)).toContainText("2 lines");
	for (const [key, name, place] of [
		["Enter", "old-20000", "1 of 2 lines"],
		["Enter", "new-20000", "2 of 2 lines"],
		["Enter", "old-20000", "1 of 2 lines"],
		["Shift+Enter", "new-20000", "2 of 2 lines"],
	] as const) {
		await page.keyboard.press(key);
		await expect(line(page, name)).toBeInViewport();
		await expect(line(page, name)).toHaveAttribute("data-found", "");
		await expect(code(page)).toContainText(place);
	}
	// Pressed again in the field, the shortcut is the browser's.
	const isTaken = await find(page).evaluate((field) => {
		const init = { key: "f", metaKey: true, bubbles: true, cancelable: true };
		return !field.dispatchEvent(new KeyboardEvent("keydown", init));
	});
	expect(isTaken).toBe(false);
	await find(page).fill("nowhere");
	await expect(code(page)).toContainText("No line has this");
	// The mark goes with the text that the line was found for.
	await expect(code(page).locator("[data-found]")).toHaveCount(0);
});

test("whole: C4 the keyboard alone reaches and opens each of 340 files", async ({ page }) => {
	test.slow();
	await page.goto("/reviews/scale%2Fpatterns/review-changes?view=tree");
	await page.getByRole("treeitem").first().focus();
	const focused = () =>
		page.evaluate(() => {
			const { key = "", file } = (document.activeElement as HTMLElement | null)?.dataset ?? {};
			return { key, file };
		});
	const opened = new Set<string>();
	for (let before = "", now = await focused(); now.key !== before; now = await focused()) {
		if (now.file !== undefined) {
			await page.keyboard.press("Enter");
			await expect(page).toHaveURL(new RegExp(`file=${now.file}(&|$)`));
			await code(page).waitFor();
			opened.add(now.file);
		}
		before = now.key;
		await page.keyboard.press("ArrowDown");
	}
	expect(opened.size).toBe(340);
	await expect(page.locator(".review-progress")).toContainText(" of 340");
});

test("whole: C18 a review of 340 files draws every row, and has no control for long lists", async ({
	page,
}) => {
	await page.goto("/reviews/scale%2Fpatterns/review-changes?view=tree&file=file_output_001");
	await code(page).locator("tr[data-line]").first().waitFor();
	await expect(page.locator("[role=treeitem][data-file]")).toHaveCount(340);
	await expect(page.getByRole("button", { name: "Show in pages" })).toHaveCount(0);
	await expect(find(page)).toHaveCount(0);
});
