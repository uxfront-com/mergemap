import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Locator, Page, Route } from "@playwright/test";

import type { SnapshotManifest } from "../../packages/contracts/src/index";

const changes = "/reviews/pr-482/review-changes";
const patterns = "/reviews/scale%2Fpatterns/review-changes";

const manifestOf = (fixture: string): SnapshotManifest =>
	JSON.parse(
		readFileSync(
			new URL(`../../fixtures/${fixture}/snapshot-manifest.json`, import.meta.url),
			"utf8",
		),
	);
const flowkit = manifestOf("pr-482");

declare global {
	interface Window {
		/** How often the map was drawn, and every call its canvas had. */
		canvasUse: { draws: number; calls: number };
	}
}

/** Counts what reaches a canvas. Each drawing fills its background once. */
async function countDraws(page: Page): Promise<void> {
	await page.addInitScript(() => {
		window.canvasUse = { draws: 0, calls: 0 };
		const { prototype } = CanvasRenderingContext2D;
		for (const [name, { value }] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) {
			if (typeof value === "function") {
				Object.defineProperty(prototype, name, {
					value(...given: Array<unknown>) {
						window.canvasUse.calls += 1;
						window.canvasUse.draws += name === "fillRect" ? 1 : 0;
						return value.apply(this, given);
					},
				});
			}
		}
	});
}
const drawsOn = (page: Page) => page.evaluate(() => window.canvasUse.draws);

const mapOn = (page: Page) => page.getByRole("region", { name: "Impact map" });
const pointsOn = (page: Page) => mapOn(page).locator(".impact-map-point");
const tool = (page: Page, name: string) => mapOn(page).getByRole("button", { name, exact: true });
/** The list of the connections the map doesn't draw. */
const undrawnOn = (page: Page) =>
	mapOn(page).getByRole("group").filter({ hasText: "Connections not drawn" });
const fileParameter = (page: Page) => new URL(page.url()).searchParams.get("file");
const scopeParameter = (page: Page) => new URL(page.url()).searchParams.get("scope");

async function open(page: Page, address: string): Promise<void> {
	await page.goto(address);
	await expect(page).toHaveURL(/[?&]comparison=/);
	await expect(pointsOn(page).first()).toBeAttached();
}

/** Selects as another part of the screen would, through the store. */
const selectElsewhere = (page: Page, change: Record<string, string>) =>
	page.evaluate(
		(selection) =>
			window
				.useNuxtApp()
				.vueApp.config.globalProperties.$pinia._s.get("selection")
				?.select(selection),
		change,
	);

/** The center of a point, in the page. */
async function centerOf(point: Locator): Promise<{ x: number; y: number }> {
	const box = await point.boundingBox();
	if (box === null) {
		throw new Error("The point has no box.");
	}
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The middle of the map, in the page. */
const middleOf = (page: Page) => centerOf(mapOn(page).locator(".impact-map-stage"));

/** A place on the map with no point near it, for a press that means the ground. */
async function emptyPlace(page: Page): Promise<{ x: number; y: number }> {
	const box = await mapOn(page).locator(".impact-map-stage").boundingBox();
	return { x: (box?.x ?? 0) + 20, y: (box?.y ?? 0) + (box?.height ?? 0) - 20 };
}

/** Safari alone sends these events, so the tests send them themselves. */
async function pinchInSafari(
	page: Page,
	at: { x: number; y: number },
	scale: number,
): Promise<void> {
	for (const step of [
		{ type: "gesturestart", scale: 1 },
		{ type: "gesturechange", scale: Math.sqrt(scale) },
		{ type: "gesturechange", scale },
	]) {
		await mapOn(page)
			.locator(".impact-map-stage")
			.evaluate(
				(stage, given) => {
					const init = { clientX: given.x, clientY: given.y, cancelable: true };
					const event = new MouseEvent(given.type, init);
					stage.dispatchEvent(Object.assign(event, { scale: given.scale }));
				},
				{ ...at, ...step },
			);
	}
}

function expectNear(
	actual: { x: number; y: number },
	expected: { x: number; y: number },
	distance = 1,
) {
	expect(Math.hypot(actual.x - expected.x, actual.y - expected.y)).toBeLessThan(distance);
}

test("C18: a system keeps the open file it holds, and otherwise opens its first", async ({
	page,
}) => {
	const inData = flowkit.files.filter(({ ownerIds }) =>
		flowkit.subsystems.some(({ id, systemId }) => systemId === "sys_data" && ownerIds.includes(id)),
	);
	const last = inData.at(-1)?.fileId;
	expect(inData.length).toBeGreaterThan(1);

	await open(page, `${changes}?file=${last}`);
	const data = mapOn(page).getByRole("button", { name: "Data Layer, 3 files" });
	await expect(data).toHaveAttribute("aria-current", "true");
	await data.click();
	await expect.poll(() => scopeParameter(page)).toBe("system");
	expect(fileParameter(page)).toBe(last);

	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	await core.click();
	await expect(core).toHaveAttribute("aria-current", "true");
	await data.click();
	await expect.poll(() => fileParameter(page)).toBe(inData[0]?.fileId);
	expect(scopeParameter(page)).toBe("system");
});

test("C18: a dense group opens its first file, which leaves the group", async ({ page }) => {
	await open(page, `${patterns}?file=file_page_012`);
	await tool(page, "Center selection").click();
	await expect(mapOn(page).getByRole("button", { name: "page-012.md" })).toBeVisible();
	const group = pointsOn(page).filter({ hasText: "130 more files" });
	await group.focus();
	await page.keyboard.press("Enter");
	const named = manifestOf("scale/patterns");
	const opened = await expect
		.poll(() => fileParameter(page))
		.not.toBe("file_page_012")
		.then(() => fileParameter(page));
	const owner = named.files.find(({ fileId }) => fileId === opened)?.ownerIds.join();
	const siblings = named.files.filter(({ ownerIds }) => ownerIds.join() === owner);
	// The summit stands alone, so the first file is the first of the others.
	expect(siblings.slice(0, 2).map(({ fileId }) => fileId)).toContain(opened);
	await expect(pointsOn(page).filter({ hasText: "129 more files" })).toHaveCount(1);
});

test("C18: a point with no changed file opens nothing, and says so", async ({ page }) => {
	await open(page, `${changes}?file=file_scheduler&scope=subsystem`);
	await tool(page, "Center selection").click();
	const empty = mapOn(page).getByRole("button", { name: "Expressions, no changed files" });
	await expect(empty).toBeAttached();
	const before = page.url();
	await empty.focus();
	await page.keyboard.press("Enter");
	await expect(mapOn(page).getByRole("status")).toHaveText(
		"Expressions has no changed files to open.",
	);
	expect(page.url()).toBe(before);

	await selectElsewhere(page, { fileId: "file_executor" });
	await expect(mapOn(page).getByRole("status")).toHaveText("");
	await empty.focus();
	await page.keyboard.press("Enter");
	await expect(mapOn(page).getByRole("status")).not.toHaveText("");
	await mapOn(page).getByRole("button", { name: "Storage, 2 files" }).focus();
	await page.keyboard.press("Enter");
	await expect(mapOn(page).getByRole("status")).toHaveText("");
});

test("C20: one worker lays the map out, once for all the tabs", async ({ page }) => {
	const workers: Array<string> = [];
	page.on("worker", (worker) => workers.push(worker.url()));
	await open(page, changes);
	const tabs = page.getByRole("navigation", { name: "Review", exact: true });
	await tabs.getByRole("link", { name: "Findings" }).click();
	await expect(mapOn(page)).toHaveCount(0);
	await tabs.getByRole("link", { name: "Review changes" }).click();
	await expect(pointsOn(page).first()).toBeAttached();
	expect(workers).toHaveLength(1);
	await expect.poll(() => page.workers()).toHaveLength(0);
});

test("a layout that failed is tried again when the tab opens again", async ({ page }) => {
	const scripts = /worker[^/]*\.js/;
	await page.route(scripts, (route) => route.abort());
	await page.goto(changes);
	await expect(mapOn(page).getByRole("status")).toContainText("can't be drawn");
	await page.unroute(scripts);
	const tabs = page.getByRole("navigation", { name: "Review", exact: true });
	await tabs.getByRole("link", { name: "Findings" }).click();
	await tabs.getByRole("link", { name: "Review changes" }).click();
	await expect(pointsOn(page).first()).toBeAttached();
});

test("another snapshot of the review gets its own map", async ({ page }) => {
	await open(page, changes);
	await expect(mapOn(page).getByRole("button", { name: "Data Layer, 3 files" })).toBeAttached();
	// The store goes from one to the other at once, as with a provider that has both.
	await page.evaluate(() => {
		const store: unknown = window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("review");
		const reviews = store as { state: { review: { manifest: SnapshotManifest } } };
		const { review } = reviews.state;
		const [first, ...files] = review.manifest.files.filter(({ ownerIds }) =>
			ownerIds.includes("sub_storage"),
		);
		const manifest = {
			...review.manifest,
			snapshotId: "snap_next",
			files: first ? [first] : files,
		};
		Object.assign(reviews, { state: { ...reviews.state, review: { ...review, manifest } } });
	});
	await expect(mapOn(page).getByRole("button", { name: "Data Layer, 1 file" })).toBeAttached();
	await expect(
		mapOn(page).getByRole("button", { name: "Core Engine, no changed files" }),
	).toBeAttached();
});

test("C20: the canvas gets no call at rest, and one drawing for each change", async ({ page }) => {
	await countDraws(page);
	await open(page, `${changes}?file=file_scheduler`);
	expect(await drawsOn(page)).toBe(1);
	const before = await page.evaluate(() => window.canvasUse.calls);
	expect(before).toBeGreaterThan(0);
	// The criterion is two seconds with nothing happening, so there's nothing to wait for instead.
	await page.waitForTimeout(2000);
	expect(await page.evaluate(() => window.canvasUse.calls)).toBe(before);

	for (const [index, name] of ["Zoom in", "Zoom out", "Fit connections"].entries()) {
		await tool(page, name).click();
		await expect.poll(() => drawsOn(page)).toBe(index + 2);
	}
	// Another file moves the camera as well, and is still one drawing.
	await page.evaluate(() =>
		window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("selection")
			?.select({ fileId: "file_notify" }),
	);
	await expect(page.getByRole("region", { name: "Code diff" })).toContainText("notify.ts");
	expect(await drawsOn(page)).toBe(5);
});

test("C20: no store holds a layout or a typed array", async ({ page }) => {
	await open(page, `${changes}?file=file_scheduler`);
	const found = await page.evaluate(() => {
		const stores = window.useNuxtApp().vueApp.config.globalProperties.$pinia._s;
		const seen = new Set<unknown>();
		const held: Array<string> = [];
		const walk = (value: unknown, path: string): void => {
			if (typeof value !== "object" || value === null || seen.has(value)) {
				return;
			}
			seen.add(value);
			if (
				ArrayBuffer.isView(value) ||
				Object.prototype.toString.call(value) === "[object ArrayBuffer]" ||
				"contours" in value
			) {
				held.push(path);
				return;
			}
			for (const [key, child] of Object.entries(value)) {
				walk(child, `${path}.${key}`);
			}
		};
		for (const [name, store] of stores) {
			// What the store itself offers, without Pinia's own links to the app.
			for (const [key, value] of Object.entries(store)) {
				if (!key.startsWith("_") && !key.startsWith("$")) {
					walk(value, `${name}.${key}`);
				}
			}
		}
		return { held, seen: seen.size };
	});
	expect(found.held).toEqual([]);
	// The walk reached the manifest, which is most of what the stores hold.
	expect(found.seen).toBeGreaterThan(flowkit.files.length);
});

test("the camera stays through a tab change, and another review starts afresh", async ({
	page,
}) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const start = await centerOf(core);
	await tool(page, "Zoom in").click();
	const zoomed = await centerOf(core);
	expect(Math.hypot(zoomed.x - start.x, zoomed.y - start.y)).toBeGreaterThan(5);

	const tabs = page.getByRole("navigation", { name: "Review", exact: true });
	await tabs.getByRole("link", { name: "Checks" }).click();
	await tabs.getByRole("link", { name: "Review changes" }).click();
	expectNear(await centerOf(core), zoomed);

	await page.evaluate((address) => window.useNuxtApp().$router.push(address), patterns);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("scale/patterns");
	await expect(pointsOn(page).first()).toBeAttached();
	await page.evaluate((address) => window.useNuxtApp().$router.push(address), changes);
	await expect(core).toBeAttached();
	expectNear(await centerOf(core), start);
});

test("a drag turns the map, and chooses nothing where it ends", async ({ page }) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const integrations = mapOn(page).getByRole("button", { name: "Integrations, 1 file" });
	const start = await centerOf(core);
	const other = await centerOf(integrations);
	const address = page.url();
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(start.x + 80, start.y + 30, { steps: 4 });
	await page.mouse.up();
	const turned = await centerOf(core);
	const otherTurned = await centerOf(integrations);
	// Two points move by different amounts, so the map turned and didn't slide.
	expect(
		Math.hypot(
			turned.x - start.x - (otherTurned.x - other.x),
			turned.y - start.y - (otherTurned.y - other.y),
		),
	).toBeGreaterThan(5);
	expect(page.url()).toBe(address);
	// A key press isn't the click that ends the drag.
	await core.focus();
	await page.keyboard.press("Enter");
	await expect(core).toHaveAttribute("aria-current", "true");
	await page.goBack();
	await expect(core).not.toHaveAttribute("aria-current");

	// Chrome gives a drag's click to the map. Another browser may give it to the point below.
	await integrations.dispatchEvent("click", { detail: 1 });
	// The next press is a click again, and the only entry the drag and it left in the history.
	await core.click();
	await expect(core).toHaveAttribute("aria-current", "true");
	await page.goBack();
	await expect(core).not.toHaveAttribute("aria-current");
	expect(page.url()).toBe(address);
});

test("a press that slips by a few pixels is still a click", async ({ page }) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const start = await centerOf(core);
	await page.mouse.move(start.x, start.y);
	await page.mouse.down();
	await page.mouse.move(start.x + 2, start.y + 2);
	await page.mouse.up();
	await expect(core).toHaveAttribute("aria-current", "true");
	expect(await centerOf(core)).toEqual(start);
});

test("the right button turns nothing, and neither does a press that left the map", async ({
	page,
}) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const start = await centerOf(core);
	const { x, y } = await emptyPlace(page);
	await page.mouse.move(x, y);
	await page.mouse.down({ button: "right" });
	await page.mouse.move(x + 60, y, { steps: 3 });
	await page.mouse.up({ button: "right" });
	expect(await centerOf(core)).toEqual(start);

	// Two pixels over the edge is too short for a drag, and its release is never seen.
	const edge = x - 20;
	await page.mouse.move(edge + 1, y);
	await page.mouse.down();
	await page.mouse.move(edge - 2, y);
	await page.mouse.up();
	await page.mouse.move(edge + 100, y, { steps: 3 });
	expect(await centerOf(core)).toEqual(start);
});

test("an arrow key with a modifier stays the browser's", async ({ page }) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const start = await centerOf(core);
	for (const modifier of ["altKey", "ctrlKey", "metaKey"]) {
		const wasLeft = await core.evaluate((point, held) => {
			const press = { key: "ArrowLeft", bubbles: true, cancelable: true, [held]: true };
			return point.dispatchEvent(new KeyboardEvent("keydown", press));
		}, modifier);
		expect(wasLeft).toBe(true);
	}
	expect(await centerOf(core)).toEqual(start);
});

test("a drag goes on past the edge of the map", async ({ page }) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const { x, y } = await emptyPlace(page);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 20, y + 60, { steps: 4 });
	const outside = await centerOf(core);
	await page.mouse.move(x + 120, y + 60, { steps: 4 });
	await page.mouse.up();
	const further = await centerOf(core);
	expect(Math.hypot(further.x - outside.x, further.y - outside.y)).toBeGreaterThan(5);
});

test("Shift and a drag slide the map with the pointer, and so does each arrow key", async ({
	page,
}) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const start = await centerOf(core);
	const from = await emptyPlace(page);
	await page.keyboard.down("Shift");
	await page.mouse.move(from.x, from.y);
	await page.mouse.down();
	await page.mouse.move(from.x + 60, from.y - 25, { steps: 5 });
	await page.mouse.up();
	await page.keyboard.up("Shift");
	expectNear(await centerOf(core), { x: start.x + 60, y: start.y - 25 });

	// The press put the focus on the map, so the keys work with no Tab.
	await page.keyboard.press("ArrowRight");
	expectNear(await centerOf(core), { x: start.x + 20, y: start.y - 25 });
	await page.keyboard.press("ArrowUp");
	expectNear(await centerOf(core), { x: start.x + 20, y: start.y + 15 });
	await page.keyboard.press("ArrowLeft");
	await page.keyboard.press("ArrowDown");
	expectNear(await centerOf(core), { x: start.x + 60, y: start.y - 25 });

	await tool(page, "Zoom out").focus();
	await page.keyboard.press("ArrowRight");
	expectNear(await centerOf(core), { x: start.x + 20, y: start.y - 25 });
});

test("a wheel and a trackpad's pinch zoom around the pointer, and never scroll the page", async ({
	page,
}) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const data = mapOn(page).getByRole("button", { name: "Data Layer, 3 files" });
	const apart = async () => {
		const [a, b] = [await centerOf(core), await centerOf(data)];
		return Math.hypot(a.x - b.x, a.y - b.y);
	};
	const at = await centerOf(core);
	const start = await apart();
	const scrolls = await page.evaluateHandle(() => {
		const left: Array<number> = [];
		window.addEventListener("wheel", (event) => {
			if (!event.defaultPrevented) {
				left.push(event.deltaY);
			}
		});
		return left;
	});
	await page.mouse.move(at.x, at.y);
	await page.mouse.wheel(0, -200);
	await expect.poll(apart).toBeGreaterThan(start * 1.2);
	expectNear(await centerOf(core), at, 12);
	await page.mouse.wheel(0, 200);
	await expect.poll(async () => Math.abs((await apart()) - start)).toBeLessThan(1);
	expect(await scrolls.jsonValue()).toEqual([]);

	await pinchInSafari(page, at, 1.5);
	expect((await apart()) / start).toBeCloseTo(1.5, 1);
});

test("a trackpad's pinch and a wheel that counts lines zoom by their own steps", async ({
	page,
}) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const data = mapOn(page).getByRole("button", { name: "Data Layer, 3 files" });
	const apart = async () => (await centerOf(data)).x - (await centerOf(core)).x;
	const zoomBy = async (init: { deltaY: number; deltaMode: number; ctrlKey: boolean }) => {
		const before = await apart();
		await mapOn(page)
			.locator(".impact-map-stage")
			.evaluate((stage, given) => {
				stage.dispatchEvent(new WheelEvent("wheel", { cancelable: true, ...given }));
			}, init);
		return (await apart()) / before;
	};
	expect(await zoomBy({ deltaY: -20, deltaMode: 0, ctrlKey: true })).toBeCloseTo(1.22, 1);
	// One notch is 3 lines, which is 48 pixels.
	expect((await zoomBy({ deltaY: -3, deltaMode: 1, ctrlKey: false })) - 1).toBeCloseTo(0.075, 2);
});

test("a zoom that goes back a little keeps the level it reached", async ({ page }) => {
	await open(page, changes);
	const system = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const { x, y } = await centerOf(system);
	await page.mouse.move(x, y);
	await expect(async () => {
		await page.mouse.wheel(0, -20);
		await expect(system).toHaveCount(0, { timeout: 50 });
	}).toPass({ intervals: [0], timeout: 10_000 });
	const point = mapOn(page).getByRole("button", { name: "Execution, 6 files" });
	const before = await point.getAttribute("style");
	await page.mouse.wheel(0, 40);
	await expect(point).not.toHaveAttribute("style", before ?? "");
	await expect(system).toHaveCount(0);
});

test.describe("on a phone", () => {
	test.use({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
		deviceScaleFactor: 3,
	});

	test("two fingers zoom the map, and one turns it", async ({ page }) => {
		await open(page, changes);
		const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
		const data = mapOn(page).getByRole("button", { name: "Data Layer, 3 files" });
		const apart = async () => (await centerOf(data)).x - (await centerOf(core)).x;
		const start = await apart();
		const { x, y } = await middleOf(page);
		const touch = await page.context().newCDPSession(page);
		const send = (type: "touchStart" | "touchMove" | "touchEnd", ...points: Array<number>) =>
			touch.send("Input.dispatchTouchEvent", {
				type,
				touchPoints: points.map((offset, id) => ({ x: x + offset, y: y + 100, id })),
			});
		await send("touchStart", -40, 40);
		await send("touchMove", -60, 60);
		await send("touchMove", -80, 80);
		await send("touchEnd");
		expect((await apart()) / start).toBeCloseTo(2, 1);

		const before = await apart();
		await send("touchStart", 0);
		// Safari on a phone sends its own pinch as well, for fingers the map already follows.
		await pinchInSafari(page, { x, y }, 2);
		expect(await apart()).toBe(before);
		await send("touchMove", 30);
		await send("touchMove", 60);
		await send("touchEnd");
		expect(Math.abs((await apart()) - before)).toBeGreaterThan(5);
		expect(await page.evaluate(() => [window.scrollY, visualViewport?.scale])).toEqual([0, 1]);
	});

	test("nothing below the map moves as it loads", async ({ page }) => {
		const held: Array<Route> = [];
		await page.route(/worker[^/]*\.js/, (route) => void held.push(route));
		await page.goto(changes);
		await expect(mapOn(page).getByRole("status")).toHaveText("Drawing the map…");
		await expect(undrawnOn(page).locator("summary")).toBeHidden();
		const below = page.locator(".review-columns");
		const before = await below.boundingBox();
		expect(held).toHaveLength(1);
		await held[0]?.continue();
		await expect(pointsOn(page).first()).toBeAttached();
		await expect(undrawnOn(page).locator("summary")).toBeVisible();
		expect(await below.boundingBox()).toEqual(before);
	});

	test("every system has its label, and the canvas has two pixels for each one", async ({
		page,
	}) => {
		await open(page, changes);
		await expect(mapOn(page).locator(".impact-map-label.is-placed")).toHaveCount(6);
		const ratio = await mapOn(page)
			.locator("canvas")
			.evaluate((canvas: HTMLCanvasElement) => canvas.width / canvas.clientWidth);
		expect(ratio).toBeCloseTo(2, 1);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
	});
});

test("no two labels overlap, at any level and angle", async ({ page }) => {
	const overlaps = async () =>
		mapOn(page).evaluate((map) => {
			const boxes = [...map.querySelectorAll(".impact-map-label.is-placed")].map((label) => ({
				name: label.textContent?.trim(),
				box: label.getBoundingClientRect(),
			}));
			const over = boxes.flatMap(({ name, box }, index) =>
				boxes.slice(index + 1).flatMap(({ name: other, box: next }) => {
					const isApart =
						box.right <= next.left ||
						next.right <= box.left ||
						box.bottom <= next.top ||
						next.bottom <= box.top;
					return isApart ? [] : [`${name} and ${other}`];
				}),
			);
			return { count: boxes.length, over };
		});
	for (const address of [`${changes}?file=file_scheduler`, `${patterns}?file=file_output_001`]) {
		await open(page, address);
		await tool(page, "Center selection").click();
		for (let step = 0; step < 8; step += 1) {
			const { count, over } = await overlaps();
			expect(over).toEqual([]);
			expect(count).toBeGreaterThan(0);
			await tool(page, "Zoom out").click();
			const { x, y } = await emptyPlace(page);
			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x + 45, y - 10, { steps: 2 });
			await page.mouse.up();
		}
	}
});

test("a crowded point shows its label under the pointer, with focus and while selected", async ({
	page,
}) => {
	await page.setViewportSize({ width: 500, height: 900 });
	await open(page, `${changes}?file=file_scheduler&scope=subsystem`);
	await tool(page, "Center selection").click();
	const hidden = mapOn(page).locator(".impact-map-point:not(.is-outside)", {
		has: page.locator(".impact-map-label:not(.is-placed)"),
		hasNotText: "no changed files",
	});
	await expect(async () => {
		await tool(page, "Zoom out").click();
		expect(await hidden.count()).toBeGreaterThan(0);
	}).toPass({ timeout: 5000 });
	const name = (await hidden.first().getAttribute("aria-label")) ?? "";
	const point = mapOn(page).getByRole("button", { name, exact: true });
	const label = point.locator(".impact-map-label");
	const { x, y } = await centerOf(point);
	await page.mouse.move(x, y);
	await expect(label).toHaveClass(/is-placed/);
	await page.mouse.move(0, 0);
	await expect(label).not.toHaveClass(/is-placed/);
	await point.focus();
	await expect(label).toHaveClass(/is-placed/);
	await page.keyboard.press("Enter");
	await expect(point).toHaveAttribute("aria-current", "true");
	await point.blur();
	await expect(label).toHaveClass(/is-placed/);
});

test("a label asked for shows even where every place covers another point", async ({ page }) => {
	await open(page, `${patterns}?file=file_output_001`);
	await tool(page, "Center selection").click();
	for (let step = 0; step < 4; step += 1) {
		await tool(page, "Zoom out").click();
		const names = await mapOn(page)
			.locator(".impact-map-point:not(.is-outside)")
			.evaluateAll((points) => points.map((point) => point.getAttribute("aria-label") ?? ""));
		for (const name of names) {
			const point = mapOn(page).getByRole("button", { name, exact: true });
			await point.focus();
			await expect(point.locator(".impact-map-label")).toHaveClass(/is-placed/, { timeout: 1000 });
		}
	}
});

test("Tab reaches every point, and brings one past the edge into view", async ({ page }) => {
	await open(page, `${changes}?file=file_scheduler`);
	await tool(page, "Center selection").click();
	const points = pointsOn(page);
	await expect(points).toHaveCount(17);
	await expect(mapOn(page).locator(".is-outside")).not.toHaveCount(0);
	const stage = await mapOn(page).locator(".impact-map-stage").boundingBox();

	await tool(page, "Reset the map").focus();
	const names: Array<string | null> = [];
	for (let index = 0; index < 17; index += 1) {
		await page.keyboard.press("Tab");
		const point = points.nth(index);
		await expect(point).toBeFocused();
		await expect(point).not.toHaveClass(/is-outside/);
		await expect(point.locator(".impact-map-label")).toHaveClass(/is-placed/);
		const { x, y } = await centerOf(point);
		expect(x).toBeGreaterThanOrEqual(stage?.x ?? 0);
		expect(x).toBeLessThanOrEqual((stage?.x ?? 0) + (stage?.width ?? 0));
		expect(y).toBeGreaterThanOrEqual(stage?.y ?? 0);
		expect(y).toBeLessThanOrEqual((stage?.y ?? 0) + (stage?.height ?? 0));
		names.push(await point.getAttribute("aria-label"));
	}
	expect(new Set(names).size).toBe(17);
	expect(await page.evaluate(() => window.scrollY)).toBe(0);
	await page.keyboard.press("Enter");
	await expect(points.nth(16)).toHaveAttribute("aria-current", "true");
	await expect(points.nth(16)).toBeFocused();
});

test("the buttons center the open file, fit its connections and reset the map", async ({
	page,
}) => {
	await open(page, changes);
	await expect(tool(page, "Center selection")).toBeDisabled();
	await expect(tool(page, "Fit connections")).toBeDisabled();

	await open(page, `${changes}?file=file_scheduler`);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const start = await centerOf(core);
	await tool(page, "Center selection").click();
	const scheduler = mapOn(page).getByRole("button", { name: "scheduler.ts" });
	expectNear(await centerOf(scheduler), await middleOf(page));

	await tool(page, "Fit connections").click();
	await expect(mapOn(page).getByRole("button", { name: "Storage, 2 files" })).not.toHaveClass(
		/is-outside/,
	);
	await tool(page, "Reset the map").click();
	expectNear(await centerOf(core), start);
});

test("a file opened elsewhere comes into view, and one opened on the map moves nothing", async ({
	page,
}) => {
	await open(page, changes);
	const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
	const start = await centerOf(core);
	await core.click();
	await expect(core).toHaveAttribute("aria-current", "true");
	expectNear(await centerOf(core), start);

	await page.evaluate(() =>
		window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("selection")
			?.select({ fileId: "file_database", scope: "file" }),
	);
	const database = mapOn(page).getByRole("button", { name: "database.ts" });
	await expect(database).toHaveAttribute("aria-current", "true");
	expectNear(await centerOf(database), await middleOf(page));
});

for (const { owners, ids } of [
	{ owners: "no owner", ids: "" },
	{ owners: "owners in two systems", ids: '"sub_webhooks", "sub_storage"' },
]) {
	test(`a file with ${owners}, chosen on the whole map, moves nothing`, async ({ page }) => {
		await page.route("**/_nuxt/**/*.js", async (route) => {
			const response = await route.fetch();
			const body = await response.text();
			await route.fulfill({
				response,
				body: body.replaceAll('"ownerIds": ["sub_webhooks"]', `"ownerIds": [${ids}]`),
			});
		});
		await open(page, changes);
		const lone = mapOn(page).getByRole("button", { name: "notify.ts" });
		const core = mapOn(page).getByRole("button", { name: "Core Engine, 6 files" });
		const before = [await centerOf(lone), await centerOf(core)];
		await lone.click();
		await expect(lone).toHaveAttribute("aria-current", "true");
		await expect.poll(() => fileParameter(page)).toBe("file_notify");
		await expect(core).toBeAttached();
		expect([await centerOf(lone), await centerOf(core)]).toEqual(before);
	});
}

test("a closed list names each connection the map doesn't draw", async ({ page }) => {
	await open(page, changes);
	const list = undrawnOn(page);
	const summary = list.locator("summary");
	await expect(list).not.toHaveAttribute("open");
	const count = Number((await summary.textContent())?.match(/\d+$/)?.[0]);
	expect(count).toBeGreaterThan(0);
	await summary.click();
	await expect(list.getByRole("listitem")).toHaveCount(count);
	await expect(list.getByText("executor.ts imports scheduler.ts", { exact: true })).toBeVisible();
	// One between two systems is drawn, until the map shows them as one.
	await expect(list.getByText("scheduler.ts imports database.ts")).toHaveCount(0);
});

for (const { name, spoil } of [
	{
		name: "no canvas",
		spoil: (page: Page) =>
			page.addInitScript(() => {
				HTMLCanvasElement.prototype.getContext = () => null;
			}),
	},
	{
		name: "a worker that doesn't load",
		spoil: (page: Page) => page.route(/worker[^/]*\.js/, (route) => route.abort()),
	},
	{
		name: "ownership that contradicts itself",
		spoil: (page: Page) =>
			page.route("**/_nuxt/**/*.js", async (route) => {
				const response = await route.fetch();
				const body = await response.text();
				await route.fulfill({
					response,
					body: body.includes("snap_482")
						? body.replaceAll(/(systemId\W+)sys_data/g, "$1sys_gone")
						: body,
				});
			}),
	},
]) {
	test(`${name}: the page says so, points to Tree and still works`, async ({ page }) => {
		const errors: Array<string> = [];
		page.on("pageerror", (error) => errors.push(error.message));
		await spoil(page);
		await page.goto(`${changes}?file=file_scheduler`);
		await expect(mapOn(page).getByRole("status")).toHaveText(
			"The map can't be drawn here. Use Tree to reach every changed file.",
		);
		await expect(mapOn(page).locator("canvas")).toHaveCount(0);
		await expect(page.getByRole("region", { name: "Code diff" })).toContainText("scheduler.ts");
		const navigator = page.getByRole("navigation", { name: "Review navigator" });
		await expect(navigator.getByRole("tree")).toHaveCount(0);
		await mapOn(page).getByRole("button").click();
		await expect(navigator.getByRole("tree")).toBeVisible();
		await expect(navigator.getByRole("button", { name: "Tree" })).toBeFocused();
		await page.getByRole("link", { name: "Findings" }).click();
		await expect(page.getByRole("heading", { level: 2 })).toHaveText("Findings");
		expect(errors).toEqual([]);
	});
}

test("the map has no axe violation, with a file open and its lists open", async ({ page }) => {
	await open(page, `${changes}?file=file_scheduler`);
	await tool(page, "Center selection").click();
	await tool(page, "Zoom out").click();
	for (const summary of await mapOn(page).locator("summary").all()) {
		await summary.click();
	}
	const { violations } = await new AxeBuilder({ page }).analyze();
	expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
});
