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

const tabList = (page: Page) => page.getByRole("navigation", { name: "Review", exact: true });
const currentTab = (page: Page) => tabList(page).locator('[aria-current="page"]');

const navigatorOn = (page: Page) => page.getByRole("navigation", { name: "Review navigator" });
const codeOn = (page: Page) => page.getByRole("region", { name: "Code diff" });
const scopesOn = (page: Page) => page.getByRole("navigation", { name: "Behavior scope" });

/** What Review changes marks as current, once the open file's diff is there. */
async function selected(page: Page) {
	await expect(navigatorOn(page)).toBeVisible();
	await expect(page.getByText("Loading the diff…")).toHaveCount(0);
	return page.evaluate(() => {
		const [scope, view, path, pattern] = [
			".crumbs [aria-current]",
			'.navigator-views [aria-pressed="true"]',
			".nav-section[aria-current] > h3",
			'[data-pattern] [aria-expanded="true"] .nav-group-name',
		].map((selector) => document.querySelector(selector)?.textContent?.trim() ?? null);
		return {
			scope,
			view,
			path,
			pattern,
			file: document.querySelector(".diff-path")?.getAttribute("title") ?? null,
			line: document.querySelector("tr[data-cited]")?.getAttribute("data-line") ?? null,
		};
	});
}

/** Waits for the page to mark these as current. */
async function expectSelected(
	page: Page,
	expected: Record<string, string | ReturnType<typeof expect.stringContaining> | null | undefined>,
): Promise<void> {
	await expect.poll(() => selected(page)).toMatchObject(expected);
}

/** The address's parameters, once the app has written its one form of it. */
async function parameters(page: Page): Promise<Record<string, string>> {
	await expect(page).toHaveURL(/[?&]comparison=/);
	return Object.fromEntries(new URL(page.url()).searchParams);
}

/** What the browser tests reach of the running app, for what no control does. */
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

test("a review address opened directly shows the review", async ({ page }) => {
	const response = await page.goto(`${changes}?file=file_executor`);
	expect(response?.status()).toBe(200);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("pr-482");
	await expectSelected(page, { file: "src/execution/executor.ts" });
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
	// The development server sends hundreds of files for a first page, which a busy machine slows.
	await currentTab(page).waitFor({ timeout: 20_000 });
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

const guides = `${patterns}/review-changes`;
/** The group of 131 files that each gain a link to a guide. */
const guideLinks = {
	id: "cmp_patterns/insert-lines/0848c0a6cd4f",
	name: "Add “  guide: ../../docs/guides/guide-….md” after “warning L…: line … breaks this rule”",
};
const question = expect.stringContaining("Do the new links point at the right guide?");
for (const { field, address, act, parameter, shown } of [
	{
		field: "comparison",
		address: guides,
		act: async () => {},
		parameter: { comparison: "cmp_patterns" },
		shown: {},
	},
	{
		field: "file",
		address: `${guides}?view=tree`,
		act: (page: Page) => navigatorOn(page).getByRole("treeitem", { name: "page-012.md" }).click(),
		parameter: { file: "file_page_012" },
		shown: { file: "docs/reference/page-012.md" },
	},
	{
		field: "behavior scope",
		address: `${guides}?file=file_page_012`,
		act: (page: Page) => scopesOn(page).getByRole("button", { name: "Documentation" }).click(),
		parameter: { scope: "system" },
		shown: { scope: "Documentation" },
	},
	{
		field: "review path",
		address: guides,
		act: (page: Page) => navigatorOn(page).getByRole("button", { name: "page-001.md" }).click(),
		parameter: { path: "path_guides", file: "file_page_001" },
		shown: { path: question },
	},
	{
		field: "pattern",
		address: `${guides}?view=patterns`,
		act: (page: Page) => navigatorOn(page).getByRole("button", { name: guideLinks.name }).click(),
		parameter: { pattern: guideLinks.id },
		shown: { pattern: guideLinks.name, view: "Patterns" },
	},
	{
		field: "evidence anchor",
		address: `${changes}?file=file_executor`,
		act: (page: Page) =>
			page.getByRole("button", { name: "Evidence at executor.ts, line 89" }).click(),
		parameter: { anchor: "ev_cancel_check", file: "file_executor" },
		shown: { file: "src/execution/executor.ts", line: "new-89" },
	},
]) {
	test(`the ${field} survives a round trip through the address`, async ({ page, browser }) => {
		await page.goto(address);
		await parameters(page);
		await act(page);
		await expectSelected(page, shown);
		await expect.poll(() => parameters(page)).toMatchObject(parameter);
		const before = await selected(page);

		const other = await browser.newContext();
		const opened = await other.newPage();
		await opened.goto(page.url());
		await expectSelected(opened, before);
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
	await expectSelected(page, before);
	await page.goForward();
	await expect(currentTab(page)).toHaveText(/Findings/);
});

// An unknown comparison, since a known one opens. `tabs.spec.ts` follows those.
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
		await expectSelected(page, before);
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
	await page.goto(`${changes}?anchor=ev_cancel_check&view=tree`);
	const before = { file: "src/execution/executor.ts", line: "new-89" };
	await expectSelected(page, before);
	await navigatorOn(page).getByRole("treeitem", { name: "database.ts" }).click();
	const after = { file: "src/storage/database.ts", line: null };
	await expectSelected(page, after);
	await expect(page.getByRole("alert")).toHaveCount(0);

	await page.goBack();
	await expectSelected(page, before);
	await page.goForward();
	await expectSelected(page, after);
});

for (const old of ["review", "unified-review"]) {
	test(`T40: a ${old} link keeps its path, pattern, file and scope`, async ({ page }) => {
		const query = {
			file: "file_output_001",
			scope: "subsystem",
			path: "path_guides",
			pattern: guideLinks.id,
		};
		await page.goto(`${patterns}/${old}?${new URLSearchParams(query)}`);
		await expect(currentTab(page)).toHaveText(/Review changes/);
		expect(await parameters(page)).toEqual({ comparison: "cmp_patterns", ...query });
		expect(new URL(page.url()).pathname).toBe(`${patterns}/review-changes`);
		await expectSelected(page, {
			file: "examples/case-001/expected.txt",
			scope: "Examples",
			view: "Patterns",
			pattern: guideLinks.name,
		});
		// The path shows in its own view.
		await navigatorOn(page).getByRole("button", { name: "Plan" }).click();
		await expectSelected(page, {
			path: question,
		});
	});
}

for (const { old, query, shown } of [
	{
		old: "files-changed",
		query: "file=file_status_feed&anchor=ev_stale_estimate&scope=subsystem",
		shown: { scope: "Status feed", line: "new-23" },
	},
	{
		old: "behavior-review",
		query: "file=file_route_planner&anchor=bc_order&scope=system",
		shown: { scope: "Dispatch", line: "new-147" },
	},
	{
		old: "behavior-review",
		query: "file=file_route_planner&anchor=bc_capacity",
		shown: { scope: "route-planner.ts", line: "new-76" },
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
		await expectSelected(page, { file: expect.stringMatching(/\.ts$/), view: "Tree", ...shown });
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
		part: "area",
		address: `${changes}?area=sub_x`,
		message: "This review has no area “sub_x”.",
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
		await expect(codeOn(page)).toHaveCount(0);
		if (opens) {
			await tabList(page).getByRole("link", { name: "Review changes" }).click();
			await expect(page.getByRole("alert")).toHaveCount(0);
			await expect(page.getByText("No file is open.")).toBeVisible();
			await expect(codeOn(page)).toHaveCount(0);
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
			// Kept under the real file's `etag`, this text would come back when the page asks again.
			const headers = { ...response.headers(), "cache-control": "no-store" };
			return answered === null
				? route.abort()
				: route.fulfill({ response, headers, body: answered });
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

test("text and headings have the theme's sizes, whichever controls the app is built with", async ({
	page,
}) => {
	await page.goto(changes);
	await expect(page.getByRole("heading", { level: 3, name: "Impact map" })).toBeVisible();
	const sizes = await page.evaluate(() =>
		["html", "body", "h1", "h2", "h3"].map((name) => {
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
	// The last thing the page renders, so the checks below read all of it.
	await expect(page.getByRole("link", { name: "the sample review" })).toBeVisible();
	await expect(page.getByRole("alert")).toHaveCount(0);
	expect(await violationsOn(page)).toEqual([]);
	await page.goto("/settings/profile");
	await expect(page.getByRole("alert")).toHaveText("There is nothing at “/settings/profile”.");
	await page.getByRole("link", { name: "the sample review" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("pr-482");
});
