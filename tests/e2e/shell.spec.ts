import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import version from "../../packages/contracts/schemas/version.json" with { type: "json" };

const changes = "/reviews/pr-482/review-changes";
const patterns = "/reviews/scale%2Fpatterns";
const anchors = "/reviews/scale%2Fanchors";

const tabs = [
	{ name: "overview", label: "Overview" },
	{ name: "review-changes", label: "Review changes" },
	{ name: "findings", label: "Findings" },
	{ name: "checks", label: "Checks" },
	{ name: "commits", label: "Commits" },
	{ name: "activity", label: "Activity" },
];

const tabList = (page: Page) => page.getByRole("navigation", { name: "Review" });
const currentTab = (page: Page) => tabList(page).locator('[aria-current="page"]');

/** What Review changes says the address selects, by its label. */
async function selected(page: Page): Promise<Record<string, string>> {
	const list = page.locator("dl.selected");
	await expect(list).toBeVisible();
	const labels = await list.locator("dt").allTextContents();
	const values = await list.locator("dd").allTextContents();
	return Object.fromEntries(labels.map((label, index) => [label, values[index] ?? ""]));
}

/** The address's parameters, once the app has written its one form of it. */
async function parameters(page: Page): Promise<Record<string, string>> {
	await expect(page).toHaveURL(/[?&]comparison=/);
	return Object.fromEntries(new URL(page.url()).searchParams);
}

/** What the browser tests reach of the running app, for what no control does yet. */
interface RunningApp {
	$router: { push(address: string): Promise<void> };
	vueApp: {
		config: {
			globalProperties: {
				$pinia: {
					_s: Map<string, { select(change: Record<string, string>): Promise<void> }>;
				};
			};
		};
	};
}

declare global {
	interface Window {
		useNuxtApp(): RunningApp;
	}
}

/** Selects through the store, until Review changes has a control to click. */
async function select(page: Page, selection: Record<string, string>): Promise<void> {
	await page.evaluate(async (change) => {
		const store = window.useNuxtApp().vueApp.config.globalProperties.$pinia._s.get("selection");
		if (store === undefined) {
			throw new Error("The app has no selection store.");
		}
		await store.select(change);
	}, selection);
}

test("a review address opened directly shows the review", async ({ page }) => {
	const response = await page.goto(`${changes}?file=file_executor`);
	expect(response?.status()).toBe(200);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("pr-482");
	expect(await selected(page)).toMatchObject({ File: "src/execution/executor.ts" });
});

test("pr-482 opens with no request to another origin", async ({ page, baseURL, context }) => {
	const foreign: Array<string> = [];
	context.on("request", (request) => {
		const url = new URL(request.url());
		if (url.protocol !== "data:" && url.origin !== baseURL) {
			foreign.push(request.url());
		}
	});
	const errors: Array<string> = [];
	page.on("pageerror", (error) => errors.push(error.message));
	await page.goto(changes);
	await expect(currentTab(page)).toHaveText(/Review changes\s*18/);
	expect(await context.cookies()).toEqual([]);
	expect(foreign).toEqual([]);
	expect(errors).toEqual([]);
});

test("a review has six tabs in order, each with its own address", async ({ page }) => {
	await page.goto("/reviews/pr-482");
	await expect(tabList(page).getByRole("link")).toHaveText(
		tabs.map(({ label }) => new RegExp(`^\\s*${label}`)),
	);
	await expect(currentTab(page)).toHaveText(/Overview/);
	for (const { name, label } of tabs) {
		await page.goto(`/reviews/pr-482/${name}`);
		await expect(currentTab(page)).toHaveCount(1);
		await expect(currentTab(page)).toHaveText(new RegExp(label));
		await expect(currentTab(page)).toHaveAttribute(
			"href",
			`/reviews/pr-482/${name}?comparison=cmp_482`,
		);
	}
});

for (const [review, count] of [
	["pr-482", 18],
	["scale%2Fpatterns", 340],
] as const) {
	test(`Review changes has its icon and the file count of ${review}`, async ({ page }) => {
		await page.goto(`/reviews/${review}`);
		const tab = tabList(page).getByRole("link", { name: "Review changes" });
		await expect(tab.locator("small")).toHaveText(String(count));
		await expect(tab.locator("svg.lucide-file-diff")).toBeVisible();
		await expect(tabList(page).locator("small")).toHaveCount(1);
	});
}

for (const { field, review, change, parameter, shown } of [
	{
		field: "comparison",
		review: patterns,
		change: {},
		parameter: { comparison: "cmp_patterns" },
		shown: {},
	},
	{
		field: "file",
		review: patterns,
		change: { fileId: "file_page_012" },
		parameter: { file: "file_page_012" },
		shown: { File: "docs/reference/page-012.md" },
	},
	{
		field: "behavior scope",
		review: patterns,
		change: { fileId: "file_page_012", scope: "system" },
		parameter: { scope: "system" },
		shown: { Scope: "system: Documentation" },
	},
	{
		field: "review path",
		review: patterns,
		change: { pathId: "path_guides" },
		parameter: { path: "path_guides" },
		shown: { "Review path": "Do the new links point at the right guide?" },
	},
	{
		field: "pattern",
		review: patterns,
		change: { patternId: "cmp_patterns/add-guide-link", view: "patterns" },
		parameter: { pattern: "cmp_patterns/add-guide-link" },
		shown: { Pattern: "add-guide-link", View: "patterns" },
	},
	{
		field: "evidence anchor",
		review: "/reviews/pr-482",
		change: { anchorId: "ev_cancel_check" },
		parameter: { anchor: "ev_cancel_check", file: "file_executor" },
		shown: { File: "src/execution/executor.ts", Line: "89, on the new side" },
	},
]) {
	test(`the ${field} survives a round trip through the address`, async ({ page, browser }) => {
		await page.goto(`${review}/review-changes`);
		await parameters(page);
		await select(page, change);
		const before = await selected(page);
		expect(before).toMatchObject(shown);
		// An anchor's file joins the address just after the anchor does.
		await expect.poll(() => parameters(page)).toMatchObject(parameter);

		const other = await browser.newContext();
		const opened = await other.newPage();
		await opened.goto(page.url());
		expect(await selected(opened)).toEqual(before);
		expect(opened.url()).toBe(page.url());
		await other.close();
	});
}

test("Back and Forward restore the tab and the selection after a tab change", async ({ page }) => {
	await page.goto(`${changes}?file=file_executor&scope=system`);
	const before = await selected(page);
	await tabList(page).getByRole("link", { name: "Findings" }).click();
	await expect(currentTab(page)).toHaveText(/Findings/);
	expect(await parameters(page)).toMatchObject({ file: "file_executor", scope: "system" });

	await page.goBack();
	await expect(currentTab(page)).toHaveText(/Review changes/);
	expect(await selected(page)).toEqual(before);
	await page.goForward();
	await expect(currentTab(page)).toHaveText(/Findings/);
});

// No fixture has two comparisons, so the one the address changes to is unknown.
for (const { part, unknown, message } of [
	{
		part: "comparison",
		unknown: `${changes}?comparison=cmp_9&file=file_executor`,
		message: "This review has no comparison “cmp_9”.",
	},
	{
		part: "review",
		unknown: "/reviews/pr-9/review-changes?comparison=cmp_482&file=file_executor",
		message: "There is no review “pr-9”.",
	},
]) {
	test(`the page follows a changed ${part}, and history restores each`, async ({ page }) => {
		const opened = `${changes}?comparison=cmp_482&file=file_executor`;
		await page.goto(opened);
		const before = await selected(page);

		await page.evaluate((address) => window.useNuxtApp().$router.push(address), unknown);
		await expect(page.getByRole("alert")).toHaveText(message);
		await expect(page.getByRole("status")).toHaveCount(0);
		await expect(tabList(page)).toHaveCount(0);

		await page.goBack();
		await expect(currentTab(page)).toHaveText(/Review changes/);
		expect(await selected(page)).toEqual(before);
		expect(page.url().endsWith(opened)).toBe(true);
		await page.goForward();
		await expect(page.getByRole("alert")).toHaveText(message);
		expect(page.url().endsWith(unknown)).toBe(true);
	});
}

test("leaving a review whose address the app rewrote", async ({ page }) => {
	await page.goto("/");
	await page.goto("/reviews/pr-482/files-changed");
	expect(await parameters(page)).toEqual({ comparison: "cmp_482", view: "tree" });
	await page.goBack();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mergemap");
});

test("Back and Forward restore the selection after a file change", async ({ page }) => {
	await page.goto(`${changes}?anchor=ev_cancel_check`);
	const before = await selected(page);
	expect(before).toMatchObject({ File: "src/execution/executor.ts" });
	await select(page, { fileId: "file_database" });
	const after = await selected(page);
	expect(after).toMatchObject({ File: "src/storage/database.ts", Evidence: "None selected" });
	await expect(page.getByRole("alert")).toHaveCount(0);

	await page.goBack();
	await expect(page.locator("dl.selected")).toContainText("executor.ts");
	expect(await selected(page)).toEqual(before);
	await page.goForward();
	await expect(page.locator("dl.selected")).toContainText("database.ts");
	expect(await selected(page)).toEqual(after);
});

for (const old of ["review", "unified-review"]) {
	test(`T40: a ${old} link keeps its path, pattern, file and scope`, async ({ page }) => {
		const query = {
			file: "file_output_001",
			scope: "subsystem",
			path: "path_guides",
			pattern: "cmp_patterns/add-guide-link",
		};
		await page.goto(`${patterns}/${old}?${new URLSearchParams(query)}`);
		await expect(currentTab(page)).toHaveText(/Review changes/);
		expect(await parameters(page)).toEqual({ comparison: "cmp_patterns", ...query });
		expect(new URL(page.url()).pathname).toBe(`${patterns}/review-changes`);
		expect(await selected(page)).toMatchObject({
			File: "examples/case-001/expected.txt",
			Scope: "subsystem: Examples",
			View: "patterns",
			"Review path": "Do the new links point at the right guide?",
			Pattern: "add-guide-link",
		});
	});
}

for (const { old, query, shown } of [
	{
		old: "files-changed",
		query: "file=file_status_feed&anchor=ev_stale_estimate&scope=subsystem",
		shown: { Scope: /^subsystem: \w/, Line: "23, on the new side" },
	},
	{
		old: "behavior-review",
		query: "file=file_route_planner&anchor=bc_order&scope=system",
		shown: { Scope: /^system: \w/, Line: "147, on the new side" },
	},
	{
		old: "behavior-review",
		query: "file=file_route_planner&anchor=bc_capacity",
		shown: { Scope: /^file: \w/, Line: "76, on the new side" },
	},
]) {
	test(`T41: a ${old} link with ${query} opens the same change in Tree`, async ({ page }) => {
		await page.goto(`${anchors}/${old}?${query}`);
		await expect(currentTab(page)).toHaveText(/Review changes/);
		expect(await parameters(page)).toEqual({
			comparison: "cmp_anchors",
			view: "tree",
			...Object.fromEntries(new URLSearchParams(query)),
		});
		expect(await selected(page)).toMatchObject({
			File: expect.stringMatching(/\.ts$/),
			View: "tree",
			Scope: expect.stringMatching(shown.Scope),
			Line: shown.Line,
		});
	});
}

for (const { part, address, message, opens = true } of [
	{
		part: "review",
		address: "/reviews/pr-9/review-changes",
		message: "There is no review “pr-9”.",
		opens: false,
	},
	{
		part: "comparison",
		address: `${changes}?comparison=cmp_9&file=file_executor`,
		message: "This review has no comparison “cmp_9”.",
		opens: false,
	},
	{
		part: "tab",
		address: "/reviews/pr-482/settings",
		message: "This review has no tab “settings”.",
	},
	{
		part: "file",
		address: `${changes}?file=file_x&anchor=ev_race`,
		message: "This review has no file “file_x”.",
	},
	{
		part: "scope",
		address: `${changes}?scope=team`,
		message: "This review has no scope “team”.",
	},
	{ part: "view", address: `${changes}?view=grid`, message: "This review has no view “grid”." },
	{
		part: "path",
		address: `${changes}?path=path_x`,
		message: "This review has no path “path_x”.",
	},
	{
		part: "pattern",
		address: `${changes}?pattern=cmp_482/x`,
		message: "This review has no pattern “cmp_482/x”.",
	},
	{
		part: "anchor",
		address: `${changes}?anchor=ev_x`,
		message: "This review has no anchor “ev_x”.",
	},
	{
		part: "second file",
		address: `${changes}?file=file_executor&file=file_database`,
		message: "This address gives more than one file: “file_executor” and “file_database”.",
	},
]) {
	test(`an unknown ${part} names what wasn't found`, async ({ page }) => {
		await page.goto(address);
		await expect(page.getByRole("alert")).toHaveText([message]);
		// The address stays as it was given, and names nothing the reader didn't ask for.
		expect(page.url().endsWith(address)).toBe(true);
		await expect(tabList(page)).toHaveCount(opens ? 1 : 0);
		// What the page shows, without the connections the map keeps in a closed list.
		await expect(page.locator("main")).not.toContainText(/\.ts\b/, { useInnerText: true });
		if (opens) {
			await tabList(page).getByRole("link", { name: "Review changes" }).click();
			await expect(page.getByRole("alert")).toHaveCount(0);
			expect(await selected(page)).toMatchObject({ File: "None selected", Line: "None selected" });
		}
	});
}

test("an address with two comparisons shows neither", async ({ page }) => {
	await page.goto(`${changes}?comparison=cmp_482&comparison=cmp_9`);
	await expect(page.getByRole("alert")).toHaveText(
		"This address gives more than one comparison: “cmp_482” and “cmp_9”.",
	);
	await expect(tabList(page)).toHaveCount(0);
	await expect(page.locator("header")).not.toContainText("From");
});

test("an older link with an unknown file still shows its tab", async ({ page }) => {
	await page.goto("/reviews/pr-482/files-changed?file=file_x");
	await expect(page.getByRole("alert")).toHaveText("This review has no file “file_x”.");
	await expect(currentTab(page)).toHaveText(/Review changes/);
});

for (const { name, message, answer } of [
	{
		name: "a snapshot of another major version",
		message: "This snapshot uses contract version 99.0.0",
		answer: (body: string) => body.replaceAll(version.version, "99.0.0"),
	},
	{ name: "a provider that fails", message: "This review can't be opened.", answer: () => null },
]) {
	test(`${name} shows an error and its message`, async ({ page }) => {
		let changed = 0;
		await page.route("**/_nuxt/**/*.js", async (route) => {
			const response = await route.fetch();
			const body = await response.text();
			// The fixture's own chunk, which is the only one that holds its snapshot.
			if (!body.includes("snap_482")) {
				return route.fulfill({ response });
			}
			changed += 1;
			const answered = answer(body);
			return answered === null ? route.abort() : route.fulfill({ response, body: answered });
		});
		let loads = 0;
		page.on("load", () => (loads += 1));
		await page.goto(changes);
		await expect(page.getByRole("alert")).toContainText(message);
		await expect(page.getByRole("alert")).toHaveText(/\w{3,}.*\. .*\w{3,}/);
		await expect(page.getByRole("status")).toHaveCount(0);
		await expect(tabList(page)).toHaveCount(0);
		expect(changed).toBeGreaterThan(0);
		expect(loads).toBe(1);

		// Trying again opens the review once its data can be read. The browser may still be loading
		// other chunks, whose requests have to be answered first.
		await page.unrouteAll({ behavior: "wait" });
		await page.getByRole("link", { name: "Try again" }).click();
		await expect(currentTab(page)).toHaveText(/Review changes/);
	});
}

for (const { name, label } of tabs.filter((tab) => tab.name !== "review-changes")) {
	test(`${label} says it has no content yet`, async ({ page }) => {
		await page.goto(`/reviews/pr-482/${name}`);
		const main = page.locator("main");
		await expect(main.getByRole("heading", { level: 2 })).toHaveText(label);
		await expect(main.locator("p")).toHaveText(["This tab has no content yet."]);
		await expect(main.locator("dl")).toHaveCount(0);
	});
}

test("text and headings have the theme's sizes, whichever controls the app is built with", async ({
	page,
}) => {
	await page.goto(changes);
	await expect(page.getByRole("heading", { level: 3 })).toBeVisible();
	const sizes = await page.evaluate(() =>
		["html", "body", "h1", "h2", "h3", "dd"].map((name) => {
			const element = document.querySelector(name);
			return [name, element === null ? "" : getComputedStyle(element).fontSize];
		}),
	);
	expect(Object.fromEntries(sizes)).toEqual({
		html: "16px",
		body: "14px",
		h1: "16px",
		h2: "17px",
		h3: "14px",
		dd: "14px",
	});
});

const violationsOn = async (page: Page) =>
	(await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [
		id,
		nodes.map(({ html }) => html),
	]);

test("all six tabs open by pointer, with no axe violation", async ({ page }) => {
	await page.goto("/reviews/pr-482/activity");
	for (const { label } of tabs) {
		await tabList(page).getByRole("link", { name: label }).click();
		await expect(currentTab(page)).toHaveText(new RegExp(label));
		await expect(page.getByRole("heading", { level: 2 })).toHaveText(label);
		expect(await violationsOn(page)).toEqual([]);
	}
});

test("all six tabs open by keyboard alone, with no axe violation", async ({ page }) => {
	await page.goto("/reviews/pr-482/activity");
	await expect(currentTab(page)).toHaveText(/Activity/);
	await page.keyboard.press("Tab");
	await expect(page.getByRole("link", { name: "Mergemap" })).toBeFocused();
	for (const { label } of tabs) {
		await page.keyboard.press("Tab");
		const link = tabList(page).getByRole("link", { name: label });
		await expect(link).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(currentTab(page)).toHaveText(new RegExp(label));
		await expect(page.getByRole("heading", { level: 2 })).toHaveText(label);
		// The tab keeps the focus, so the next press reaches the next one.
		await expect(link).toBeFocused();
		expect(await violationsOn(page)).toEqual([]);
	}
});

test("the start page leads to the sample review, and says when an address is no page", async ({
	page,
}) => {
	await page.goto("/");
	await expect(page.getByRole("alert")).toHaveCount(0);
	expect(await violationsOn(page)).toEqual([]);
	await page.goto("/settings/profile");
	await expect(page.getByRole("alert")).toHaveText("There is nothing at “/settings/profile”.");
	await page.getByRole("link", { name: "the sample review" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("pr-482");
});
