import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import type { Commit, SnapshotManifest } from "../../packages/contracts/src/index";
import { tokens } from "../../packages/ui/src/tokens";

const flowkit: SnapshotManifest = JSON.parse(
	readFileSync(new URL("../../fixtures/pr-482/snapshot-manifest.json", import.meta.url), "utf8"),
);
const commitOf = (place: number): Commit =>
	JSON.parse(
		readFileSync(
			new URL(`../../fixtures/pr-482/commit/cmp_482_${place}.json`, import.meta.url),
			"utf8",
		),
	);

const at = (tab: string, query = ""): string => `/reviews/pr-482/${tab}${query && `?${query}`}`;
const phone = { width: 390, height: 844 };

const main = (page: Page) => page.locator("main");
const tabs = (page: Page) => page.getByRole("navigation", { name: "Review", exact: true });
const tab = (page: Page, name: string) => tabs(page).getByRole("link", { name });
const map = (page: Page) => page.getByRole("region", { name: "Impact map" });
const stage = (page: Page) => map(page).locator(".impact-map-stage");
const details = (page: Page) => page.getByRole("region", { name: "Impact details" });
const strip = (page: Page) => page.getByRole("region", { name: "Open commit" });
const listOf = (page: Page, name: string) =>
	page.getByRole("list", { name, exact: true }).getByRole("listitem");
const detail = (page: Page) => page.getByRole("region", { name: "Finding", exact: true });
const button = (page: Page, name: string | RegExp) =>
	main(page).getByRole("button", { name, exact: true });
const parameter = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);

/** Opens a tab, and waits until the app has written its one address of it. */
async function open(page: Page, address: string): Promise<void> {
	await page.goto(address);
	await expect(page).toHaveURL(/[?&]comparison=/);
}

/** The check's finding in the list. Another finding's summary has the word "check" too. */
const cancelled = (page: Page) => listOf(page, "Findings").filter({ hasText: "A step cancelled" });

/** Waits until the map shows its points, which its controls need. */
const drawn = (page: Page) => expect(map(page).locator(".impact-map-point").first()).toBeAttached();

const lengthOf = ({ x, y }: { x: number; y: number }): number => Math.hypot(x, y);

/** The center of something on screen. */
async function centerOf(target: Locator): Promise<{ x: number; y: number }> {
	const box = await target.boundingBox();
	if (box === null) {
		throw new Error("It has no box.");
	}
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Where the points of two systems are, which says how the map lies. It waits for the map. */
async function systemsOn(page: Page) {
	const boxes = async () =>
		map(page)
			.locator(".impact-map-point")
			.evaluateAll((points) =>
				["Core Engine", "Data Layer"].flatMap((name) =>
					points
						.filter((point) => point.textContent.includes(name))
						.map((point) => {
							const { x, y } = point.getBoundingClientRect();
							return { x, y };
						}),
				),
			);
	let [core, data] = await boxes();
	await expect(async () => {
		[core, data] = await boxes();
		expect(data).toBeDefined();
	}).toPass();
	if (core === undefined || data === undefined) {
		throw new Error("The map doesn't show both systems.");
	}
	return { core, apart: { x: data.x - core.x, y: data.y - core.y } };
}

/** Presses Tab until something has the focus. */
async function tabTo(page: Page, target: Locator): Promise<void> {
	await expect(target).toBeVisible();
	const isFocused = () => target.evaluate((element) => element === document.activeElement);
	for (let presses = 0; !(await isFocused()); presses += 1) {
		expect(presses, "presses of Tab").toBeLessThan(120);
		await page.keyboard.press("Tab");
	}
}

/** How many of the map's pixels have the color of an active connection. */
const activePixels = (page: Page): Promise<number> =>
	map(page)
		.locator("canvas")
		.evaluate((canvas: HTMLCanvasElement, color) => {
			const { data = [] } =
				canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height) ?? {};
			const [red, green, blue] = [1, 3, 5].map((from) =>
				Number.parseInt(color.slice(from, from + 2), 16),
			);
			let count = 0;
			for (let index = 0; index < data.length; index += 4) {
				if (data[index] === red && data[index + 1] === green && data[index + 2] === blue) {
					count += 1;
				}
			}
			return count;
		}, tokens.terrain.edgeActive);

test("C2 selecting Execution highlights its connections, and a reload and Back restore it", async ({
	page,
}) => {
	await open(page, at("overview"));
	await expect(map(page).locator(".impact-map-point")).toHaveCount(6);
	expect(await activePixels(page)).toBe(0);
	await details(page)
		.getByRole("button", { name: /^Core Engine/ })
		.click();
	await details(page)
		.getByRole("button", { name: /^Execution/ })
		.click();
	await expect(details(page).getByRole("heading", { level: 4 })).toHaveText("Execution");
	await expect(details(page).getByRole("heading", { level: 4 })).toBeFocused();
	await expect.poll(() => activePixels(page)).toBeGreaterThan(200);
	await expect(details(page)).toContainText("scheduler.ts imports database.ts");
	expect(parameter(page, "area")).toBe("sub_execution");

	await page.reload();
	await expect(details(page).getByRole("heading", { level: 4 })).toHaveText("Execution");
	await expect.poll(() => activePixels(page)).toBeGreaterThan(200);
	await page.goBack();
	await expect(details(page).getByRole("heading", { level: 4 })).toHaveText("Core Engine");
	// Cache has no connection, so nothing is highlighted for it.
	await open(page, at("overview", "area=sub_cache"));
	await expect(map(page).locator(".impact-map-point")).toHaveCount(6);
	expect(await activePixels(page)).toBe(0);
});

test("C2 a system, a subsystem and a file are each selected on the map, which stays in place", async ({
	page,
}) => {
	await open(page, at("overview"));
	const point = (name: RegExp) => map(page).getByRole("button", { name });
	const place = details(page).getByRole("heading", { level: 4 });
	// The label is what a person clicks, and is part of its point.
	await expect(point(/^Data Layer/)).toHaveAccessibleName("Data Layer, 3 files, 1 open finding");
	const before = await systemsOn(page);
	await point(/^Data Layer/)
		.locator(".impact-map-label")
		.click();
	await expect(place).toHaveText("Data Layer");
	expect(parameter(page, "area")).toBe("sys_data");
	await expect(point(/^Data Layer/)).toHaveAttribute("aria-current", "true");
	await expect(map(page).locator("[aria-current]")).toHaveCount(1);
	await expect(point(/^Data Layer/)).toBeFocused();
	await expect(page.getByText("Impact details shows Data Layer.")).toBeAttached();
	expect(await systemsOn(page)).toEqual(before);
	// Nor does it move for a file that's opened from the details, which has no point yet.
	await details(page)
		.getByRole("button", { name: /^Storage/ })
		.click();
	await details(page)
		.getByRole("button", { name: /^database\.ts/ })
		.click();
	await expect(place).toHaveText("database.ts");
	expect((await systemsOn(page)).apart).toEqual(before.apart);
	await details(page).getByRole("button", { name: "Storage", exact: true }).click();
	await expect(place).toHaveText("Storage");
	await details(page).getByRole("button", { name: "Data Layer", exact: true }).click();
	await expect(place).toHaveText("Data Layer");

	await button(page, "Center selection").click();
	await button(page, "Zoom in").click();
	await point(/^Storage/).click();
	await expect(place).toHaveText("Storage");
	expect(parameter(page, "area")).toBe("sub_storage");
	await button(page, "Center selection").click();
	await button(page, "Zoom in").click();
	await button(page, "Zoom in").click();
	await point(/^database\.ts/).click();
	await expect(place).toHaveText("database.ts");
	await expect(point(/^database\.ts/)).toHaveAttribute("aria-current", "true");
	expect(parameter(page, "file")).toBe("file_database");
	expect(parameter(page, "area")).toBeNull();

	// The file stays the one Review changes has open, once an area is described again.
	await details(page).getByRole("button", { name: "Storage", exact: true }).click();
	await expect(place).toHaveText("Storage");
	expect(parameter(page, "file")).toBe("file_database");
	await details(page).getByRole("button", { name: "Data Layer", exact: true }).click();
	await details(page).getByRole("button", { name: "All systems" }).click();
	await expect(place).toHaveText("Systems");
	expect(parameter(page, "file")).toBeNull();
});

test("C2 a subsystem with no changed file can be selected on the map", async ({ page }) => {
	await open(page, at("overview", "area=sub_cache"));
	await drawn(page);
	await button(page, "Center selection").click();
	const cache = map(page).getByRole("button", { name: "Cache, no changed files" });
	await expect(cache).toHaveAttribute("aria-current", "true");
	await details(page).getByRole("button", { name: "Data Layer" }).click();
	await expect(cache).not.toHaveAttribute("aria-current");
	await cache.click();
	await expect(details(page).getByRole("heading", { level: 4 })).toHaveText("Cache");
	await expect(map(page).getByRole("status")).toHaveText("");
});

test("C4 the map zooms by wheel and pinch, turns by a drag, and moves by Shift and the arrows", async ({
	browser,
	page,
}) => {
	await open(page, at("overview"));
	await expect(map(page).locator(".impact-map-point")).toHaveCount(6);
	await stage(page).scrollIntoViewIfNeeded();
	let before = await systemsOn(page);
	const { x, y } = await centerOf(stage(page));
	const box = await stage(page).boundingBox();
	const ground = { x: (box?.x ?? 0) + 20, y: (box?.y ?? 0) + (box?.height ?? 0) - 20 };

	await page.mouse.move(x, y);
	await page.mouse.wheel(0, -100);
	await expect
		.poll(async () => lengthOf((await systemsOn(page)).apart) / lengthOf(before.apart))
		.toBeCloseTo(Math.exp(0.15), 1);

	// A turn changes how the systems lie, and a move doesn't.
	before = await systemsOn(page);
	const drag = async () => {
		await page.mouse.move(ground.x, ground.y);
		await page.mouse.down();
		await page.mouse.move(ground.x + 60, ground.y - 20, { steps: 4 });
		await page.mouse.up();
	};
	await drag();
	const turned = await systemsOn(page);
	expect(
		lengthOf({ x: turned.apart.x - before.apart.x, y: turned.apart.y - before.apart.y }),
	).toBeGreaterThan(5);
	await page.keyboard.down("Shift");
	await drag();
	await page.keyboard.up("Shift");
	const moved = await systemsOn(page);
	expect(moved.core.x - turned.core.x).toBeCloseTo(60, 0);
	expect(moved.core.y - turned.core.y).toBeCloseTo(-20, 0);
	expect(moved.apart.x).toBeCloseTo(turned.apart.x, 0);
	for (const [key, by] of [
		["ArrowRight", { x: -40, y: 0 }],
		["ArrowDown", { x: 0, y: -40 }],
		["ArrowLeft", { x: 40, y: 0 }],
		["ArrowUp", { x: 0, y: 40 }],
	] as const) {
		const from = await systemsOn(page);
		await page.keyboard.press(key);
		const to = await systemsOn(page);
		expect(to.core.x - from.core.x, key).toBeCloseTo(by.x, 0);
		expect(to.core.y - from.core.y, key).toBeCloseTo(by.y, 0);
	}

	const touched = await browser.newPage({ hasTouch: true, isMobile: true, viewport: phone });
	await open(touched, at("overview"));
	await stage(touched).scrollIntoViewIfNeeded();
	const start = await systemsOn(touched);
	const middle = await centerOf(stage(touched));
	const fingers = await touched.context().newCDPSession(touched);
	for (const [type, apart] of [
		["touchStart", 40],
		["touchMove", 60],
		["touchMove", 80],
		["touchEnd", undefined],
	] as const) {
		await fingers.send("Input.dispatchTouchEvent", {
			type,
			touchPoints:
				apart === undefined
					? []
					: [-apart, apart].map((offset, id) => ({ x: middle.x + offset, y: middle.y, id })),
		});
	}
	await expect
		.poll(async () => lengthOf((await systemsOn(touched)).apart) / lengthOf(start.apart))
		.toBeGreaterThan(1.5);
	await touched.close();
});

test("C6 each tab, and each comparison, has a camera of its own", async ({ page }) => {
	await open(page, at("overview"));
	const start = await systemsOn(page);
	await button(page, "Zoom in").click();
	await expect.poll(() => systemsOn(page)).not.toEqual(start);
	const overview = await systemsOn(page);

	await tab(page, "Review changes").click();
	await expect(page.locator(".review-navigator")).toBeVisible();
	await expect(map(page).locator(".impact-map-point")).toHaveCount(6);
	const reader = await systemsOn(page);
	await button(page, "Zoom out").click();
	await button(page, "Zoom out").click();
	await expect.poll(() => systemsOn(page)).not.toEqual(reader);
	const away = await systemsOn(page);
	await tab(page, "Overview").click();
	await expect.poll(() => systemsOn(page)).toEqual(overview);
	await tab(page, "Review changes").click();
	await expect.poll(() => systemsOn(page)).toEqual(away);

	// A commit's Overview starts afresh, and the whole one is as it was.
	await tab(page, "Commits").click();
	await listOf(page, "Commits").nth(2).getByRole("link").click();
	await tab(page, "Overview").click();
	await expect(strip(page)).toBeVisible();
	await expect(map(page).locator(".impact-map-point")).toHaveCount(6);
	const fresh = await page.context().newPage();
	await open(fresh, page.url());
	expect((await systemsOn(page)).apart).toEqual((await systemsOn(fresh)).apart);
	await fresh.close();
	await strip(page).getByRole("link", { name: "All changes" }).click();
	await expect(strip(page)).toHaveCount(0);
	await expect.poll(() => systemsOn(page)).toEqual(overview);
});

test("C7 with no canvas, Tab and Enter reach and select every system, subsystem and file", async ({
	page,
}) => {
	test.slow();
	await page.addInitScript(() => {
		HTMLCanvasElement.prototype.getContext = () => null;
	});
	await open(page, at("overview"));
	await expect(map(page).getByRole("status")).toHaveText(
		"The map can't be drawn here. Impact details lists everything on it.",
	);
	const go = async (name: string) => {
		const row = details(page).getByRole("button", { name, exact: false });
		await tabTo(page, row.first());
		await page.keyboard.press("Enter");
		await expect(details(page).getByRole("heading", { level: 4 })).toHaveText(
			name === "All systems" ? "Systems" : name,
		);
	};
	const names = new Map(
		flowkit.files.map(({ fileId, newPath }) => [fileId, newPath?.split("/").at(-1) ?? ""]),
	);
	const selected = new Set<string | null>();
	for (const system of flowkit.systems) {
		await go(system.name);
		selected.add(parameter(page, "area"));
		for (const subsystem of flowkit.subsystems.filter(({ systemId }) => systemId === system.id)) {
			await go(subsystem.name);
			selected.add(parameter(page, "area"));
			for (const { fileId } of flowkit.files.filter(({ ownerIds }) =>
				ownerIds.includes(subsystem.id),
			)) {
				await go(names.get(fileId) ?? "");
				selected.add(parameter(page, "file"));
				await go(subsystem.name);
			}
			await go(system.name);
		}
		await go("All systems");
	}
	expect([...selected].sort()).toEqual(
		[
			...flowkit.systems.map(({ id }) => id),
			...flowkit.subsystems.map(({ id }) => id),
			...flowkit.files.map(({ fileId }) => fileId),
		].sort(),
	);
	expect(selected.size).toBe(6 + 21 + 18);
});

test("C8 no store holds a layout, a typed array, a canvas or a worker", async ({ page }) => {
	await open(page, at("overview", "area=sub_execution"));
	await expect(map(page).locator(".impact-map-point")).toHaveCount(6);
	const walked = await page.evaluate(() => {
		const { $pinia } = window.useNuxtApp().vueApp.config.globalProperties;
		const seen = new Set<unknown>();
		const held: Array<string> = [];
		const walk = (value: unknown, path: string): void => {
			if (typeof value !== "object" || value === null || seen.has(value)) {
				return;
			}
			seen.add(value);
			const isHeavy =
				ArrayBuffer.isView(value) ||
				/^\[object (?:ArrayBuffer|Worker|HTML.*Element|CanvasRendering.*)\]$/.test(
					Object.prototype.toString.call(value),
				) ||
				"contours" in value;
			if (isHeavy) {
				held.push(path);
				return;
			}
			for (const [key, child] of Object.entries(value)) {
				walk(child, `${path}.${key}`);
			}
		};
		for (const [name, store] of $pinia._s) {
			for (const [key, value] of Object.entries(store)) {
				if (!key.startsWith("_") && !key.startsWith("$")) {
					walk(value, `${name}.${key}`);
				}
			}
		}
		return { held, seen: seen.size, stores: [...$pinia._s.keys()].sort() };
	});
	expect(walked.held).toEqual([]);
	expect(walked.stores).toEqual(expect.arrayContaining(["findings", "review", "work"]));
	expect(walked.seen).toBeGreaterThan(flowkit.files.length);
});

test("C9 a filter by kind and by status narrows the findings, and says when none is left", async ({
	page,
}) => {
	await open(page, at("findings"));
	const rows = listOf(page, "Findings");
	for (const kind of ["Rule", "Check", "Hypothesis"]) {
		await expect(rows.filter({ hasText: kind }).first()).toContainText("Open");
		await page.getByLabel("Kind").selectOption({ label: kind });
		await expect(rows).toHaveCount(1);
		await expect(rows).toContainText(kind);
		await page.getByLabel("Kind").selectOption({ label: "All kinds" });
		await expect(rows).toHaveCount(3);
	}
	await page.getByLabel("Status").selectOption({ label: "Resolved" });
	await expect(rows).toHaveCount(0);
	const count = main(page).getByRole("status");
	await expect(count).toHaveText("No finding has this kind and status.");
	await page.getByLabel("Status").selectOption({ label: "Open" });
	await expect(count).toHaveText("3 of 3 findings");

	// A finding resolved while only open ones show leaves the list, and stays in its detail.
	await cancelled(page).getByRole("button").click();
	await button(page, "Resolve finding").click();
	await expect(rows).toHaveCount(2);
	await expect(button(page, "Reopen finding")).toBeFocused();
	await page.getByLabel("Kind").selectOption({ label: "Check" });
	await expect(rows).toHaveCount(0);
	await page.getByLabel("Status").selectOption({ label: "Resolved" });
	await expect(rows).toHaveCount(1);
	// The filter outlives a change of tab.
	await tab(page, "Checks").click();
	await tab(page, "Findings").click();
	await expect(page.getByLabel("Status")).toHaveValue("resolved");
	await expect(rows).toHaveCount(1);
});

test("C10 a finding's evidence opens its line on screen, by pointer and by keyboard", async ({
	page,
}) => {
	const line = page.locator("tr[data-cited]");
	for (const isKeyboard of [false, true]) {
		await open(page, at("findings"));
		const row = cancelled(page).getByRole("button");
		const link = detail(page).getByRole("link", { name: "executor.ts, line 89" });
		if (isKeyboard) {
			await tabTo(page, row);
			await page.keyboard.press("Enter");
			await tabTo(page, link);
			await page.keyboard.press("Enter");
		} else {
			await row.click();
			await link.click();
		}
		await expect(line).toHaveAttribute("data-line", "new-89");
		await expect(line).toBeInViewport();
		// The link went away with its tab, so the focus goes to what it led to.
		await expect(line).toBeFocused();
		expect(parameter(page, "file")).toBe("file_executor");
		await expect(page.getByRole("alert")).toHaveCount(0);
	}
});

test("C10 from a commit, evidence opens on the whole pull request, and the tab leads to no problem", async ({
	page,
}) => {
	await open(page, at("findings", "comparison=cmp_482_6&view=tree&anchor=ev_cancel_check"));
	await expect(detail(page).getByRole("heading", { level: 3 })).toContainText("cancelled");
	await tab(page, "Review changes").click();
	await expect(page).toHaveURL(/\/review-changes/);
	await expect(tab(page, "Review changes").locator("small")).toHaveText("4");
	expect(parameter(page, "anchor")).toBeNull();
	await expect(page.getByRole("alert")).toHaveCount(0);

	await page.goBack();
	await detail(page).getByRole("link", { name: "executor.ts, line 89" }).click();
	await expect(page.locator("tr[data-cited]")).toHaveAttribute("data-line", "new-89");
	expect(parameter(page, "comparison")).toBe("cmp_482");
	await expect(strip(page)).toHaveCount(0);

	// An address that asks for the evidence at the commit is told why it can't be shown there.
	await page.goto(at("review-changes", "comparison=cmp_482_6&anchor=ev_cancel_check"));
	await expect(page.getByRole("alert")).toHaveText(
		"The anchor “ev_cancel_check” is on the whole pull request, and not on this commit.",
	);
	await expect(page.locator("tr[data-cited]")).toHaveCount(0);
});

test("C11 a finding has one status in Findings, the details, the map and the decision", async ({
	page,
}) => {
	const expectStatus = async (status: "open" | "resolved") => {
		await open(page, at("findings", "anchor=ev_cancel_check"));
		await expect(cancelled(page).locator("[data-status]")).toHaveAttribute("data-status", status);
		await expect(detail(page).locator(".facts")).toContainText(
			status === "open" ? "Open" : "Resolved",
		);
		await tab(page, "Overview").click();
		// The file is selected, and its system's point has the marker.
		const words = `1 ${status} finding`;
		await expect(
			map(page).getByRole("button", { name: `Core Engine, 6 files, 1 test hidden, ${words}` }),
		).toBeVisible();
		await expect(map(page).locator(".impact-map-point", { hasText: "Core Engine" })).toContainText(
			words,
		);
		await expect(details(page).locator(".impact-findings")).toContainText(`Check, ${status}`);
		await details(page).getByRole("button", { name: "Execution" }).click();
		await expect(details(page).getByRole("button", { name: /^executor\.ts/ })).toContainText(words);
	};
	await expectStatus("open");
	await open(page, at("findings", "anchor=ev_cancel_check"));
	await button(page, "Resolve finding").click();
	await expect(button(page, "Reopen finding")).toBeVisible();
	await expectStatus("resolved");
	await tab(page, "Review changes").click();
	await button(page, "Finish review").click();
	await expect(page.getByRole("dialog")).toContainText(/2 open findings/);
	await open(page, at("findings", "anchor=ev_cancel_check&comparison=cmp_482_1"));
	await button(page, "Reopen finding").click();
	await expect(button(page, "Resolve finding")).toBeVisible();
	await expectStatus("open");
});

test("C12 a check says what it tested, and a failed one leads to its finding", async ({ page }) => {
	await open(page, at("checks"));
	const rows = listOf(page, "Checks");
	await expect(rows.getByRole("heading")).toHaveText([
		"Cancellation",
		"Import boundaries",
		"Load test",
		"Types",
		"Unit tests",
	]);
	const failed = rows.first();
	await expect(failed).toContainText("Failed");
	await expect(failed).toContainText("expected no call of bookNextRun, and saw 1");
	await expect(failed).toContainText(flowkit.comparison.head.slice(0, 7));
	await expect(rows.filter({ hasText: "not the head" })).toContainText(commitOf(6).id.slice(0, 7));
	await failed.getByRole("link").click();
	await expect(tabs(page).locator("[aria-current]")).toHaveText(/Findings/);
	await expect(detail(page).getByRole("heading", { level: 3 })).toContainText("cancelled");
	await expect(main(page)).toBeFocused();
	await detail(page).getByRole("link", { name: "Cancellation" }).click();
	await expect(rows).toHaveCount(5);
});

test("C13 a commit opens with its own files, and All changes goes back, by keyboard", async ({
	page,
}) => {
	await open(page, at("overview", "area=sub_storage&file=file_database"));
	await tab(page, "Commits").focus();
	await page.keyboard.press("Enter");
	const third = listOf(page, "Commits").nth(2).getByRole("link");
	await expect(third).toHaveText("Run a failed step again");
	await tabTo(page, third);
	await page.keyboard.press("Enter");
	await expect(main(page)).toBeFocused();
	const files = page.locator(".review-navigator [data-file]");
	await expect(files).toHaveCount(3);
	expect(
		(await files.evaluateAll((all) => all.map((file) => file.getAttribute("data-file")))).sort(),
	).toEqual(["file_executor", "file_pending", "file_scheduler"]);
	expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
		comparison: "cmp_482_3",
		view: "tree",
	});
	await expect(strip(page)).toContainText("Commit 3 of 7: Run a failed step again");

	// The commit's own change to the executor, which the sixth one changes again.
	await files.first().click();
	const code = page.getByRole("region", { name: "Code diff" });
	await expect(code).toContainText("executor.ts");
	await expect(code).not.toContainText("step.backoff");

	for (const [name, says] of [
		["Overview", true],
		["Findings", true],
		["Checks", true],
		["Commits", false],
		["Activity", true],
	] as const) {
		await tab(page, name).click();
		await expect(strip(page)).toContainText("Commit 3 of 7");
		await expect(strip(page).getByText("cover the whole pull request")).toHaveCount(says ? 1 : 0);
	}
	await expect(listOf(page, "Activity")).toHaveCount(5);
	await tab(page, "Commits").click();
	await expect(listOf(page, "Commits").locator("[aria-current]")).toHaveText(
		"Run a failed step again",
	);
	const all = strip(page).getByRole("link", { name: "All changes" });
	await all.focus();
	await page.keyboard.press("Enter");
	await expect(strip(page)).toHaveCount(0);
	await expect(main(page)).toBeFocused();
	await expect(tab(page, "Review changes").locator("small")).toHaveText("18");
	// The file is in the whole pull request too, so it stays open.
	expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({
		comparison: "cmp_482",
		file: "file_executor",
	});
});

test("C16 comments and decisions of every comparison are in Activity, newest first", async ({
	page,
}) => {
	const comment = async (name: string, body: string) => {
		await button(page, name).click();
		await page.getByRole("textbox", { name: /^Comment on/ }).fill(body);
		await button(page, "Add comment").click();
		await expect(main(page).getByText(body)).toBeVisible();
	};
	await open(page, at("review-changes", "file=file_executor&line=new-89"));
	await comment("Comment on line 89", "Is this booked twice?");
	await button(page, "Finish review").click();
	await page.getByRole("dialog").getByRole("radio", { name: "Request changes" }).check();
	await page.getByRole("dialog").getByRole("textbox").fill("Check the signal first.");
	await page.getByRole("dialog").getByRole("button", { name: "Save decision" }).click();
	await expect(page.locator(".review-decision")).toBeVisible();
	await open(page, at("review-changes", "comparison=cmp_482_3&file=file_executor&view=tree"));
	await comment("Comment on this file", "Split this commit.");

	await tab(page, "Activity").click();
	const rows = listOf(page, "Activity");
	await expect(rows).toHaveCount(8);
	await expect(rows.nth(0)).toContainText("You commented on executor.ts");
	await expect(rows.nth(0)).toContainText("Split this commit.");
	await expect(rows.nth(1)).toContainText(
		`Changes requested at ${flowkit.comparison.head.slice(0, 7)}`,
	);
	await expect(rows.nth(1)).toContainText("Check the signal first.");
	await expect(rows.nth(2)).toContainText("Is this booked twice?");
	await expect(rows.nth(3)).toContainText("Cancellation");

	await rows.nth(2).getByRole("link", { name: "executor.ts, line 89" }).click();
	await expect(page.locator("tr[data-cited]")).toHaveAttribute("data-line", "new-89");
	expect(parameter(page, "comparison")).toBe("cmp_482");
	await tab(page, "Activity").click();
	await rows.nth(0).getByRole("link", { name: "executor.ts", exact: true }).click();
	await expect(strip(page)).toContainText("Commit 3 of 7");
	await expect(main(page).getByText("Split this commit.")).toBeVisible();
});

test("C17 only a mark counts as reviewed, and the next file is the first with none", async ({
	page,
}) => {
	await open(page, at("overview"));
	await details(page)
		.getByRole("button", { name: /^Core Engine/ })
		.click();
	await details(page)
		.getByRole("button", { name: /^Execution/ })
		.click();
	await details(page)
		.getByRole("button", { name: /^executor\.ts/ })
		.click();
	await details(page).getByRole("link", { name: "Review this file" }).click();
	await expect(page.locator(".diff-path")).toHaveAttribute("title", /executor\.ts$/);
	await page.locator(".reader").evaluate((reader) => reader.scrollTo(0, reader.scrollHeight));
	await tab(page, "Overview").click();
	await expect(main(page)).toContainText("0 of 18 files reviewed");
	const next = main(page).getByRole("link", { name: "Review next file" });
	await next.click();
	await expect(page.locator(".diff-path")).toHaveAttribute("title", /workflows\.ts$/);
	await button(page, "Reviewed").click();
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
	await tab(page, "Overview").click();
	await expect(main(page)).toContainText("1 of 18 files reviewed");
	await next.click();
	await expect(page.locator(".diff-path")).toHaveAttribute("title", /executor\.ts$/);
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "false");
});

test("C18 with every file marked, Overview finishes the review, and Activity shows it", async ({
	page,
}) => {
	await open(page, at("overview"));
	await expect(button(page, "Finish review")).toHaveCount(0);
	await main(page).getByRole("link", { name: "Review next file" }).click();
	for (let count = 1; count <= 18; count += 1) {
		await button(page, "Mark & next").click();
		await expect(page.locator(".review-progress")).toContainText(`${count} of 18`);
	}
	await tab(page, "Overview").click();
	await expect(main(page)).toContainText("18 of 18 files reviewed");
	await expect(main(page).getByRole("link", { name: "Review next file" })).toHaveCount(0);
	await button(page, "Finish review").focus();
	await page.keyboard.press("Enter");
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("radio", { name: "Approve" }).check();
	await dialog.getByRole("button", { name: "Save decision" }).click();
	const words = `Approved at ${flowkit.comparison.head.slice(0, 7)}`;
	await expect(main(page)).toContainText(words);
	await tab(page, "Activity").click();
	await expect(listOf(page, "Activity").first()).toContainText(words);

	// A commit has marks of its own, and the review isn't finished from one.
	await open(page, at("overview", "comparison=cmp_482_7&view=tree"));
	await expect(main(page)).toContainText("0 of 1 file reviewed");
	await main(page).getByRole("link", { name: "Review next file" }).click();
	await button(page, "Reviewed").click();
	await expect(button(page, "Reviewed")).toHaveAttribute("aria-pressed", "true");
	await tab(page, "Overview").click();
	await expect(main(page)).toContainText("1 of 1 file reviewed");
	await expect(button(page, "Finish review")).toHaveCount(0);
});

for (const [size, viewport] of [
	["desktop", { width: 1440, height: 900 }],
	["phone", phone],
] as const) {
	test(`C19 axe finds nothing in any state of the five tabs, on a ${size}`, async ({ page }) => {
		test.slow();
		await page.setViewportSize(viewport);
		for (const address of [
			at("overview"),
			at("overview", "area=sys_core"),
			at("overview", "area=sub_execution"),
			at("overview", "area=sub_cache"),
			at("overview", "file=file_executor"),
			at("overview", "comparison=cmp_482_3&view=tree"),
			at("findings"),
			at("findings", "anchor=ev_cancel_check"),
			at("checks"),
			at("commits"),
			at("commits", "comparison=cmp_482_3&view=tree"),
			at("activity"),
			"/reviews/scale%2Fpatterns/overview",
			"/reviews/scale%2Fpatterns/findings",
			"/reviews/scale%2Fpatterns/checks",
			"/reviews/scale%2Fpatterns/commits",
			"/reviews/scale%2Fpatterns/activity",
		]) {
			await open(page, address);
			await expect(page.getByRole("heading", { level: 2 })).toHaveCount(1);
			await expect(page.getByText("Drawing the map…")).toHaveCount(0);
			const { violations } = await new AxeBuilder({ page }).analyze();
			expect(
				violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]),
				address,
			).toEqual([]);
			const past = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
			expect(past, `${address} scrolls sideways`).toBeLessThanOrEqual(0);
		}
	});
}

test("on a phone, a chosen finding takes the focus to its detail", async ({ page }) => {
	await page.setViewportSize(phone);
	await open(page, at("findings"));
	const row = listOf(page, "Findings").first().getByRole("button");
	await row.click();
	const heading = detail(page).getByRole("heading", { level: 3 });
	await expect(heading).toBeFocused();
	await expect(heading).toBeInViewport();
	// Side by side, the list keeps it.
	await page.setViewportSize({ width: 1440, height: 900 });
	const second = listOf(page, "Findings").nth(1).getByRole("button");
	await second.click();
	await expect(second).toHaveAttribute("aria-current", "true");
	await expect(second).toBeFocused();
});
