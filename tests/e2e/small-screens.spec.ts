import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { tabKey } from "./keyboard";

const at = (tab: string, query = "") => `/reviews/pr-482/${tab}${query && `?${query}`}`;
const reader = at("review-changes", "file=file_executor");
const patterns = "/reviews/scale%2Fpatterns/review-changes?view=patterns";
const phone = { width: 390, height: 844 };
const sizes = [
	["phone", phone],
	["desktop", { width: 1440, height: 900 }],
] as const;
const tabs = [
	at("overview"),
	reader,
	at("findings", "anchor=ev_cancel_check"),
	at("checks"),
	at("commits"),
	at("activity"),
];

const button = (page: Page | Locator, name: string | RegExp) =>
	page.getByRole("button", { name, exact: true });
const navigator = (page: Page) => page.getByRole("navigation", { name: "Review navigator" });
const search = (page: Page) => page.getByRole("searchbox", { name: "Search files and behavior" });
const opener = (page: Page) => button(page, "Show the full header");

async function open(page: Page, address: string): Promise<void> {
	await page.goto(address);
	await expect(page.locator("main > h2")).toHaveCount(1);
	await expect(page.getByText("Drawing the map…")).toHaveCount(0);
	await expect(page.getByText("Loading the diff…")).toHaveCount(0);
}
/** Where the header ends and where the text under it starts, on the screen. */
const edges = (page: Page) =>
	page.evaluate(() => {
		const [tabBar, behavior, title] = [".tabs", ".behavior", "main > h2"].map((selector) =>
			document.querySelector(selector)?.getBoundingClientRect(),
		);
		return { header: tabBar?.bottom ?? 0, text: (behavior ?? title)?.top ?? 0 };
	});
/** Two frames, so what follows a scroll is done and drawn. */
const settle = (page: Page) =>
	page.evaluate(
		() =>
			new Promise((done) => {
				requestAnimationFrame(() => requestAnimationFrame(done));
			}),
	);
/**
 * How far the page is scrolled, once it's drawn. Safari scrolls to what gets the focus as it draws
 * the next frame, after the focus event, so a read right after a key can be too early.
 */
async function scrollY(page: Page): Promise<number> {
	await settle(page);
	return page.evaluate(() => window.scrollY);
}
async function scroll(page: Page, by: number): Promise<void> {
	await page.evaluate((top) => window.scrollBy({ top, behavior: "instant" }), by);
	await settle(page);
}
/** Presses a button by keyboard, since Safari gives a pressed one no focus. */
async function press(page: Page, target: Locator): Promise<void> {
	await target.focus();
	await page.keyboard.press("Enter");
}
/** Scrolls until the header is folded, and gives how far it folded. */
async function fold(page: Page): Promise<number> {
	const { header } = await edges(page);
	await scroll(page, 300);
	await expect(opener(page)).toBeVisible();
	const travel = header - (await edges(page)).header;
	expect(travel).toBeGreaterThan(20);
	return travel;
}
// A script the page still asks for as a test ends has no page to go to.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

for (const [name, address] of [
	["Review changes", reader],
	["Checks", at("checks")],
] as const) {
	test(`C1 C3: the header folds by the distance scrolled, both ways, in ${name}`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 390, height: 664 });
		await open(page, address);
		const start = await edges(page);
		const travel = await fold(page);
		await expect(page.locator("h1")).toBeInViewport();
		await expect(page.locator(".tabs [aria-current]")).toBeInViewport();
		await scroll(page, -1000);
		await expect(opener(page)).toHaveCount(0);
		for (const [by, y] of [
			[10, 10],
			[10, 20],
			[200, 220],
			[-205, 15],
			[-15, 0],
			[-50, 0],
		] as const) {
			await scroll(page, by);
			const now = await edges(page);
			expect(now.header, `the header at ${y}`).toBeCloseTo(start.header - Math.min(y, travel), 0);
			const moved = start.text - start.header - (now.text - now.header);
			expect(moved, `the text at ${y}`).toBeCloseTo(Math.max(0, y - travel), 0);
		}
	});
}

for (const [how, reveal] of [
	["the button", (page: Page) => press(page, opener(page))],
	[
		"Shift+Tab",
		async (page: Page) => {
			await opener(page).focus();
			await page.keyboard.press(`Shift+${tabKey(page)}`);
		},
	],
] as const) {
	test(`C2: a header opened with ${how} keeps the text in place, and folds from there`, async ({
		page,
	}) => {
		await page.setViewportSize(phone);
		await open(page, reader);
		const travel = await fold(page);
		await scroll(page, 300);
		const folded = await edges(page);
		await reveal(page);
		await settle(page);
		await expect(page.getByRole("link", { name: "Mergemap" })).toBeFocused();
		await expect(opener(page)).toHaveCount(0);
		const shown = await edges(page);
		expect(shown.header - folded.header).toBeCloseTo(travel, 0);
		expect(shown.text - shown.header).toBeCloseTo(folded.text - folded.header, 0);
		await scroll(page, 15);
		const later = await edges(page);
		expect(shown.header - later.header).toBeCloseTo(15, 0);
		expect(later.text - later.header).toBeCloseTo(shown.text - shown.header, 0);
		// The way up keeps it open, and the diff's own header stays right under it.
		await scroll(page, -200);
		expect((await edges(page)).header).toBeCloseTo(shown.header, 0);
		await scroll(page, 500);
		await expect(opener(page)).toBeVisible();
		expect((await edges(page)).header).toBeCloseTo(folded.header, 0);
	});
}

/** Puts the Plan's step in `executor.ts` on a revision the comparison doesn't have. */
const moveStep = (page: Page, target: "file" | "line") =>
	page.route("**/_nuxt/**/*.js", async (route) => {
		const response = await route.fetch();
		const lines = `{"kind":"lines","side":"new","startLine":89,"endLine":89,"contextDigest":"sha256:${"9".repeat(64)}"}`;
		const body = (await response.text()).replaceAll(
			/("anchor": \{\s*"comparisonId": "cmp_482",\s*"fileId": "file_executor",\s*"blob": ")[0-9a-f]+(",\s*"state": "current",\s*"target": )(\{\s*"kind": "file"\s*\})/g,
			(_, before, middle, file) =>
				`${before}${"9".repeat(40)}${middle}${target === "line" ? lines : file}`,
		);
		await route.fulfill({ response, body });
	});
const elsewhere = (page: Page) =>
	page.locator(".cited-message", { hasText: "This is on another revision of the file." });

for (const [size, viewport] of sizes) {
	for (const target of ["file", "line"] as const) {
		for (const by of ["pointer", "keyboard"]) {
			test(`C4: a step on a ${target} of another revision says so, by ${by}, on a ${size}`, async ({
				page,
			}) => {
				await page.setViewportSize(viewport);
				await moveStep(page, target);
				await open(page, at("review-changes", "view=plan"));
				const step = navigator(page).locator("[data-file=file_executor]");
				await (by === "pointer" ? step.click() : press(page, step));
				await expect(elsewhere(page)).toBeInViewport();
				await expect(page.locator("tr[data-cited]")).toHaveCount(0);
				await page.reload();
				await expect(elsewhere(page)).toBeInViewport();
			});
		}
	}
}
test("C4: the sentence is the step's alone, and clears the line that was open", async ({
	page,
}) => {
	await moveStep(page, "line");
	await open(page, at("review-changes", "view=plan&file=file_executor&line=new-78"));
	await expect(page.locator("tr[data-cited]")).toHaveCount(1);
	await expect(elsewhere(page)).toHaveCount(0);
	await navigator(page).locator("[data-file=file_executor]").click();
	await expect(elsewhere(page)).toBeInViewport();
	await expect(page.locator("tr[data-cited]")).toHaveCount(0);
	// In Tree the same file is open as a file, and not as a step.
	await button(navigator(page), "Tree").click();
	await expect(elsewhere(page)).toHaveCount(0);
});
test("C4: Mark & next says it too", async ({ page }) => {
	await moveStep(page, "file");
	await open(page, at("review-changes", "view=plan&file=file_workflows"));
	await button(page, "Mark & next").click();
	await expect(page.locator(".diff-path")).toContainText("executor.ts");
	await expect(elsewhere(page)).toBeInViewport();
});

test("text at 200% fits the reader at 320 pixels", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await open(page, reader);
	await page.addStyleTag({ content: "html { font-size: 200% }" });
	await settle(page);
	expect(
		await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
	).toBeLessThanOrEqual(0);
});

/** Verdana, or what Linux has in its place, is about as wide as a text font gets. */
const wideFont = 'body, button, input { font-family: Verdana, "DejaVu Sans" !important }';
for (const [name, viewport, font] of [
	["390", phone, ""],
	["390", phone, wideFont],
	["1280", { width: 1280, height: 900 }, ""],
	["1280", { width: 1280, height: 900 }, wideFont],
] as const) {
	const inFont = font && " in a wide font";
	test(`C5: text at 200%${inFont} fits a page ${name} pixels wide, and leaves room to read`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		const views = [...tabs, at("review-changes"), at("review-changes", "view=tree")];
		for (const address of [...views, patterns]) {
			await open(page, address);
			await page.addStyleTag({ content: `html { font-size: 200% } ${font}` });
			await settle(page);
			await scroll(page, 1200);
			const { past, cut, room } = await page.evaluate(() => {
				const [tabBar, reading, bar] = [".tabs", ".reader", ".review-bar"].map((selector) =>
					document.querySelector(selector)?.getBoundingClientRect(),
				);
				const controls = document.querySelectorAll<HTMLElement>("button, a, input, summary");
				const top = Math.max(0, tabBar?.bottom ?? 0, reading?.top ?? 0);
				return {
					past: document.documentElement.scrollWidth - innerWidth,
					cut: [...controls].flatMap((control) =>
						control.checkVisibility() &&
						!control.closest(".tabs, .impact-map-stage") &&
						control.getBoundingClientRect().right > innerWidth + 1
							? [control.textContent]
							: [],
					),
					room: Math.min(innerHeight, bar?.top ?? innerHeight) - top,
				};
			});
			expect.soft(past, `${address} scrolls sideways`).toBeLessThanOrEqual(0);
			expect.soft(cut, `${address} cuts controls`).toEqual([]);
			if (address === reader) {
				expect.soft(room, "the room to read").toBeGreaterThan(name === "390" ? 400 : 100);
			}
		}
	});
}

test("C6: the open tab is in view, and the bar says at which edge more follow", async ({
	page,
}) => {
	await page.setViewportSize(phone);
	for (const [tab, more] of [
		["overview", "end"],
		["checks", "start end"],
		["activity", "start"],
	] as const) {
		await open(page, at(tab));
		await expect(page.locator(".tabs")).toHaveAttribute("data-more", more);
		const isClear = await page.locator(".tabs").evaluate((bar) => {
			const open = bar.querySelector("[aria-current]")?.getBoundingClientRect();
			const { left, right } = bar.getBoundingClientRect();
			return open !== undefined && open.left >= left && open.right <= right;
		});
		expect(isClear, `${tab} is in view`).toBe(true);
		expect(await scrollY(page)).toBe(0);
	}
	// While another tab has the focus, a resize keeps that one in view.
	const overview = page.locator(".tabs a").first();
	await overview.focus();
	await page.setViewportSize({ ...phone, width: 360 });
	await settle(page);
	await expect(overview).toBeInViewport({ ratio: 1 });
	// A wider bar has room for every tab.
	await page.setViewportSize({ width: 1280, height: 900 });
	await expect(page.locator(".tabs")).not.toHaveAttribute("data-more");
});

test.describe("C7: the focus after something closes", () => {
	for (const [size, viewport] of sizes) {
		test(`goes back from the decision dialog, on a ${size}`, async ({ page }) => {
			await page.setViewportSize(viewport);
			await open(page, reader);
			await scroll(page, 700);
			const before = await scrollY(page);
			for (const close of ["Escape", "Cancel"]) {
				await press(page, button(page, "Finish review"));
				await expect(page.getByRole("dialog")).toBeVisible();
				await (close === "Escape"
					? page.keyboard.press("Escape")
					: press(page, button(page, close)));
				await expect(page.getByRole("dialog")).toBeHidden();
				await expect(button(page, "Finish review")).toBeFocused();
				expect(await scrollY(page)).toBe(before);
			}
		});
		test(`follows a group from its preview to its undo and back, on a ${size}`, async ({
			page,
		}) => {
			await page.setViewportSize(viewport);
			await open(page, patterns);
			await press(page, navigator(page).locator("[data-pattern] h3 button").first());
			const review = button(page, /^Review as a group/);
			for (const close of ["Escape", "Cancel"]) {
				await press(page, review);
				await expect(page.getByRole("dialog")).toBeVisible();
				await (close === "Escape"
					? page.keyboard.press("Escape")
					: press(page, button(page, close)));
				await expect(review).toBeFocused();
			}
			await press(page, review);
			await press(page, button(page.getByRole("dialog"), /^Mark/));
			await expect(button(page, /^Undo \d+ marks$/)).toBeFocused();
			await page.keyboard.press("Enter");
			await expect(review).toBeFocused();
		});
		test(`goes to the filter that takes a marked group away, on a ${size}`, async ({ page }) => {
			await page.setViewportSize(viewport);
			await open(page, patterns);
			const filter = button(navigator(page), "Unreviewed");
			await press(page, filter);
			const groups = navigator(page).locator("[data-pattern]");
			const count = await groups.count();
			await press(page, groups.locator("h3 button").first());
			await press(page, button(page, /^Review as a group/));
			await press(page, button(page.getByRole("dialog"), /^Mark/));
			await expect(groups).toHaveCount(count - 1);
			await expect(filter).toBeFocused();
			await expect(filter).toBeInViewport();
		});
		test(`goes back from a comment to its line's button, on a ${size}`, async ({ page }) => {
			await page.setViewportSize(viewport);
			await open(page, at("review-changes", "file=file_executor&line=new-78"));
			const comment = page.locator('[data-comment-on="new-78"]');
			for (const close of ["Escape", "Close", "Add comment"]) {
				await press(page, comment);
				await expect(page.locator(".comment-editor textarea")).toBeFocused();
				await page.keyboard.type("Why?");
				await (close === "Escape"
					? page.keyboard.press("Escape")
					: press(page, button(page, close)));
				await expect(page.locator(".comment-editor")).toHaveCount(0);
				await expect(comment).toBeFocused();
				await expect(comment).toBeInViewport();
			}
		});
		test(`goes to the search from its cleared filter, on a ${size}`, async ({ page }) => {
			await page.setViewportSize(viewport);
			await open(page, at("review-changes"));
			await search(page).fill("no such file");
			await press(page, button(page, "Clear the search and filters"));
			await expect(search(page)).toBeFocused();
			await expect(search(page)).toHaveValue("");
		});
		test(`goes to the reader from the button of an empty one, on a ${size}`, async ({ page }) => {
			await page.setViewportSize(viewport);
			await open(page, at("review-changes"));
			if (size === "phone") {
				await press(page, button(page, "Hide the navigator"));
			}
			await press(page, button(page, "Open the first unreviewed file"));
			await expect(page.locator(".diff-path")).toBeVisible();
			await expect(page.locator(".reader")).toBeFocused();
		});
		test(`goes to Tree from a button that leaves with Plan, on a ${size}`, async ({ page }) => {
			await page.setViewportSize(viewport);
			await open(page, "/reviews/scale%2Fpatterns/review-changes?view=plan");
			await press(page, button(page, "Open Tree"));
			await expect(button(navigator(page), "Tree")).toBeFocused();
		});
	}
	test("goes back from the phone's navigator, and the page to where it was", async ({ page }) => {
		await page.setViewportSize(phone);
		await open(page, reader);
		await scroll(page, 900);
		const before = await edges(page);
		await press(page, button(page, "Show the navigator"));
		await expect(button(page, "Hide the navigator")).toBeFocused();
		await expect(search(page)).toBeInViewport();
		await page.keyboard.press("Enter");
		await expect(button(page, "Show the navigator")).toBeFocused();
		await settle(page);
		expect((await edges(page)).text).toBeCloseTo(before.text, 0);
		// Another file starts at its first line, right under the header.
		await press(page, button(page, "Show the navigator"));
		await press(page, navigator(page).locator("[data-file=file_backoff]"));
		await expect(page.locator(".diff-path")).toContainText("backoff.ts");
		await expect(page.locator(".reader")).toBeFocused();
		await expect(page.locator(".reader")).toHaveAccessibleName("backoff.ts");
		await settle(page);
		const top = await page.locator(".reader").evaluate((e) => e.getBoundingClientRect().top);
		// A scroll position is a whole pixel, and the header's height can be a fraction.
		expect(Math.abs(top - (await edges(page)).header)).toBeLessThan(1);
	});
	test("goes on to the next file, which starts under the header", async ({ page }) => {
		await page.setViewportSize(phone);
		await open(page, reader);
		// No fixture has a behavior this long, and a short page is at its start by itself.
		await page.addStyleTag({ content: ".behavior { min-block-size: 1500px }" });
		await scroll(page, 1500);
		await press(page, button(page, "Mark & next"));
		await expect(page.locator(".reader")).toBeFocused();
		await expect(page.locator(".diff-path")).not.toContainText("executor.ts");
		await expect(page.getByText("Loading the diff…")).toHaveCount(0);
		await settle(page);
		const top = await page.locator(".reader").evaluate((e) => e.getBoundingClientRect().top);
		expect(Math.abs(top - (await edges(page)).header)).toBeLessThan(1);
	});
	test("goes on from the header's button when a scroll takes it away", async ({ page }) => {
		await page.setViewportSize(phone);
		await open(page, reader);
		await fold(page);
		await opener(page).focus();
		await scroll(page, -1000);
		await expect(page.getByRole("link", { name: "Mergemap" })).toBeFocused();
	});
	test("has no header button to go on from on a wide page", async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await open(page, reader);
		await expect(opener(page)).toHaveCount(0);
	});
});

/**
 * What has the focus and can't be seen once the page is drawn, with something over it or past the
 * page's edge.
 */
async function covered(page: Page): Promise<string | undefined> {
	await settle(page);
	return page.evaluate(() => {
		const focused = document.activeElement as HTMLElement;
		if (focused === document.body) {
			return undefined;
		}
		const { left, top, width, height } = focused.getBoundingClientRect();
		const isSeen = [0.15, 0.5, 0.85].some((down) =>
			[0.1, 0.5, 0.9].some((across) => {
				const there = document.elementFromPoint(left + width * across, top + height * down);
				return there !== null && (focused.contains(there) || there.contains(focused));
			}),
		);
		return isSeen
			? undefined
			: (focused.getAttribute("aria-label") ?? focused.textContent ?? focused.tagName);
	});
}

for (const [size, viewport] of sizes) {
	test(`C8: Tab and Shift+Tab never hide what has the focus, on a ${size}`, async ({ page }) => {
		test.slow();
		await page.setViewportSize(viewport);
		for (const address of [...tabs, at("review-changes", "view=tree")]) {
			await open(page, address);
			const count = await page.evaluate(
				() =>
					[
						...document.querySelectorAll<HTMLElement>(
							"a, button, input, select, summary, [tabindex]",
						),
					].filter((control) => control.tabIndex >= 0 && control.checkVisibility()).length,
			);
			const hidden: Array<string> = [];
			for (const key of [tabKey(page), `Shift+${tabKey(page)}`]) {
				for (let presses = 0; presses < count; presses += 1) {
					await page.keyboard.press(key);
					const name = await covered(page);
					if (name !== undefined) {
						hidden.push(`${key} ${name}`);
					}
				}
			}
			expect.soft(hidden, address).toEqual([]);
		}
	});
	test(`C8: the arrow keys never hide the line with the focus, on a ${size}`, async ({ page }) => {
		await page.setViewportSize(viewport);
		await open(page, reader);
		await page.locator(".code-comment").last().focus();
		const count = await page.locator(".code-comment").count();
		const hidden: Array<string> = [];
		for (const key of ["ArrowUp", "ArrowDown"]) {
			for (let step = 1; step < count; step += 1) {
				await page.keyboard.press(key);
				const name = await covered(page);
				if (name !== undefined) {
					hidden.push(`${key} ${name}`);
				}
			}
		}
		expect(hidden).toEqual([]);
	});
}
test("C8: the diff's own header stays under the folded one, and the bar moves nothing", async ({
	page,
}) => {
	await page.setViewportSize(phone);
	await open(page, reader);
	await scroll(page, 1200);
	const own = () =>
		page
			.locator(".diff-head")
			.last()
			.evaluate((head) => head.getBoundingClientRect().top);
	expect(await own()).toBeCloseTo((await edges(page)).header, 0);
	const before = await scrollY(page);
	for (const name of ["Finish review", "Reviewed", "Comment on this file"]) {
		await button(page, name).focus();
		expect(await scrollY(page), name).toBe(before);
	}
	// It stays under an opened header as well.
	await press(page, opener(page));
	await settle(page);
	expect(await own()).toBeCloseTo((await edges(page)).header, 0);
	await scroll(page, 15);
	expect(await own()).toBeCloseTo((await edges(page)).header, 0);
});

for (const [size, viewport] of sizes) {
	test(`C9: with reduced motion nothing moves on its own, on a ${size}`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.setViewportSize(viewport);
		await open(page, reader);
		if (size === "phone") {
			await fold(page);
		}
		await press(page, button(page, "Finish review"));
		const slow = await page.evaluate(() =>
			[...document.querySelectorAll("*")].flatMap((element) =>
				[undefined, "::before", "::after", "::backdrop"].flatMap((part) => {
					const style = getComputedStyle(element, part);
					const { transitionDuration, animationName, animationDuration, scrollBehavior } = style;
					const times = [transitionDuration, animationName === "none" ? "0s" : animationDuration];
					const longest = Math.max(
						...times
							.join()
							.split(",")
							.map((time) => Number.parseFloat(time) * (time.trim().endsWith("ms") ? 1 : 1000)),
					);
					return longest > 0.0101 || scrollBehavior === "smooth"
						? [`${element.tagName}.${element.className}${part ?? ""}`]
						: [];
				}),
			),
		);
		expect(slow).toEqual([]);
	});
}

test("C14: scrolling a phone's review draws nothing on the map", async ({ page }) => {
	await page.addInitScript(() => {
		const { clearRect, fillRect } = CanvasRenderingContext2D.prototype;
		Object.assign(CanvasRenderingContext2D.prototype, {
			clearRect(this: CanvasRenderingContext2D, ...box: Parameters<typeof clearRect>) {
				sessionStorage.drawn = Number(sessionStorage.drawn ?? 0) + 1;
				clearRect.apply(this, box);
			},
			fillRect(this: CanvasRenderingContext2D, ...box: Parameters<typeof fillRect>) {
				sessionStorage.drawn = Number(sessionStorage.drawn ?? 0) + 1;
				fillRect.apply(this, box);
			},
		});
	});
	const drawn = () => page.evaluate(() => Number(sessionStorage.drawn ?? 0));
	await page.setViewportSize(phone);
	await open(page, reader);
	await expect.poll(drawn).toBeGreaterThan(0);
	await settle(page);
	const before = await drawn();
	await scroll(page, 600);
	await press(page, opener(page));
	await scroll(page, -600);
	expect(await drawn()).toBe(before);
});

test("at 320 pixels the map and Tree still name all six systems", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 844 });
	await open(page, at("review-changes", "view=tree"));
	for (const name of [
		"API Gateway",
		"Core Engine",
		"Data Layer",
		"Frontend",
		"Infrastructure",
		"Integrations",
	]) {
		const start = new RegExp(`^${name}`);
		await expect(button(page.getByRole("region", { name: "Impact map" }), start)).toHaveCount(1);
		await expect(navigator(page).getByRole("treeitem", { name: start })).toHaveCount(1);
	}
});

test("C16: a focused text area shows one ring", async ({ page }) => {
	await open(page, reader);
	await button(page, "Comment on this file").click();
	const area = page.locator(".comment-editor textarea");
	await expect(area).toBeFocused();
	const rings = await area.evaluate((focused) => {
		const found: Array<string> = [];
		for (
			let element: HTMLElement | null = focused as HTMLElement;
			element !== null && !element.matches("form");
			element = element.parentElement
		) {
			const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(element);
			if (outlineStyle !== "none" && Number.parseFloat(outlineWidth) > 0) {
				found.push(`${element.tagName} outline`);
			}
			if (boxShadow !== "none") {
				found.push(`${element.tagName} ${boxShadow}`);
			}
		}
		return found;
	});
	expect(rings).toHaveLength(1);
});
test("in a window that gets too low, the header and the diff's own let go", async ({ page }) => {
	await page.setViewportSize({ width: 640, height: 700 });
	await open(page, reader);
	await fold(page);
	await page.setViewportSize({ width: 640, height: 360 });
	await expect(opener(page)).toHaveCount(0);
	const cover = await page
		.locator(".app")
		.evaluate((app) => getComputedStyle(app).getPropertyValue("--header-cover"));
	expect(cover).toBe("0px");
	const lines = page.locator(".code-comment");
	await lines.last().scrollIntoViewIfNeeded();
	await settle(page);
	await expect(lines.last()).toBeInViewport();
	await expect(page.locator(".diff-head").last()).not.toBeInViewport();
});
test("on a phone, a finding chosen from further down starts under the header", async ({ page }) => {
	await page.setViewportSize(phone);
	await open(page, at("findings", "anchor=ev_cancel_check"));
	// A long finding, so the page goes on past its heading.
	await page.addStyleTag({ content: ".finding-detail { min-block-size: 100rem }" });
	const heading = page.locator(".finding-detail > h3");
	await page.locator(".finding-row:not([aria-current])").last().focus();
	// The row keeps the focus while the page is read on, until the heading is behind the header.
	await scroll(page, await heading.evaluate((title) => title.getBoundingClientRect().top));
	await page.keyboard.press("Enter");
	await expect(heading).toBeFocused();
	await settle(page);
	const top = await heading.evaluate((title) => title.getBoundingClientRect().top);
	expect(top).toBeGreaterThanOrEqual((await edges(page)).header);
	await expect(heading).toBeInViewport();
});

for (const height of [844, 664]) {
	test(`C5: in large text the header settles for a title of any length, ${height} pixels high`, async ({
		page,
	}) => {
		test.slow();
		await page.setViewportSize({ ...phone, height });
		await open(page, reader);
		await page.addStyleTag({ content: "html { font-size: 200% }" });
		await settle(page);
		// The recorded reviews have short titles, and a live one can have up to 256 characters.
		const unsettled = await page.evaluate(async () => {
			const header = document.querySelector<HTMLElement>(".masthead");
			const title = document.querySelector("h1");
			if (header === null || title === null) {
				throw new Error("The page has no header.");
			}
			const words = "Retry a failed step when the queue says so, and keep the count. ".repeat(4);
			const found: Array<string> = [];
			for (let length = 20; length <= 256; length += 4) {
				title.textContent = words.slice(0, length);
				window.scrollTo({ top: 0, behavior: "instant" });
				await new Promise(requestAnimationFrame);
				await new Promise(requestAnimationFrame);
				const heights = new Set([header.offsetHeight]);
				window.scrollTo({ top: 900, behavior: "instant" });
				for (let frames = 0; frames < 4; frames += 1) {
					await new Promise(requestAnimationFrame);
					heights.add(header.offsetHeight);
				}
				if (heights.size > 1) {
					found.push(`${length} characters: ${[...heights].join(", ")} pixels`);
				}
			}
			return found;
		});
		expect(unsettled).toEqual([]);
	});
}
