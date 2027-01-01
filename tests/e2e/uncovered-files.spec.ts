import { readFileSync } from "node:fs";

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { madeUpCommand } from "../../apps/web/app/review/live-support";
import { madeUpReview } from "../../packages/api/src/made-up-review";
import type { SnapshotManifest } from "../../packages/contracts/src/index";
import { reviewOf } from "../../packages/terrain/src/test-support";

// Nothing here counts on which files a recorded review leaves off its paths. A test that needs to
// know serves a made-up review with no link between its files, so it has no path of any kind.

const made = await madeUpReview();
const owners = { jobs: "sub_jobs", api: "sub_api" };
/** The made-up files by ID, in the order Plan lists them: path and owners. */
const madeUpFiles: Array<[string, string, Array<string>]> = [
	["f_routes", "src/api/routes.ts", [owners.api]],
	["f_server", "src/api/server.ts", [owners.api]],
	["f_queue_test", "src/jobs/queue.test.ts", [owners.jobs]],
	["f_queue", "src/jobs/queue.ts", [owners.jobs]],
	["f_retry", "src/jobs/retry.ts", [owners.jobs]],
	["f_shared", "src/shared.ts", [owners.api, owners.jobs]],
	["f_readme", "README.md", []],
];
const inOrder = madeUpFiles.map(([fileId]) => fileId);

/** Opens Plan on the made-up review, whose records come in another order than Plan lists them. */
async function openMadeUp(page: Page, change: Partial<SnapshotManifest> = {}): Promise<void> {
	const [file] = made.manifest.files;
	if (file === undefined) {
		throw new Error("The made-up review has no file.");
	}
	const manifest: SnapshotManifest = {
		...made.manifest,
		systems: [{ id: "sys_app", name: "App" }],
		subsystems: [
			{ id: owners.jobs, name: "Jobs", systemId: "sys_app" },
			{ id: owners.api, name: "API", systemId: "sys_app" },
		],
		files: madeUpFiles
			.map(([fileId, path, ownerIds]) => ({
				...file,
				fileId,
				oldPath: path,
				newPath: path,
				ownerIds,
			}))
			.reverse(),
		unchangedFiles: [],
		edges: [],
		evidenceIds: [],
		...change,
	};
	const command = await madeUpCommand({ ...made, manifest, patches: [], evidence: [] });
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
			const body = await answer.text();
			await route.fulfill({ status: answer.status, contentType: "application/json", body });
		} else {
			await route.continue();
		}
	});
	await open(page, "rev_1");
}
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

async function open(page: Page, name: string, query = ""): Promise<void> {
	await page.goto(`/reviews/${encodeURIComponent(name)}/review-changes?view=plan${query}`);
	await expect(page.locator(".review-progress")).toBeVisible();
}
const navigator = (page: Page) => page.getByRole("navigation", { name: "Review navigator" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const fallback = (page: Page) => page.getByRole("tree", { name: /^Files not on a (path|route)$/ });
const row = (page: Page, fileId: string) => fallback(page).locator(`[data-file="${fileId}"]`);
/** The groups and the files that show, in order: a group as its words, a file as its ID. */
const rows = (page: Page) =>
	fallback(page)
		.getByRole("treeitem")
		.evaluateAll((all) =>
			all.map(
				(each) =>
					each.getAttribute("data-file") ??
					[...each.children]
						.map(({ textContent }) => textContent.trim())
						.join(" ")
						.trim(),
			),
		);
const filesIn = (page: Page) =>
	fallback(page)
		.locator("[data-file]")
		.evaluateAll((all) => all.map((each) => each.getAttribute("data-file") ?? ""));
const opened = (page: Page, fileId: string) =>
	expect(page).toHaveURL((url) => url.searchParams.get("file") === fileId);
/** The open review's own paths, which the app may add to. */
const stopsOf = (page: Page): Promise<Array<string>> =>
	page.evaluate(() => {
		const store: unknown = window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("review");
		const { state } = store as {
			state: { review: { paths: Array<{ stops: Array<{ fileId: string }> }> } };
		};
		return state.review.paths.flatMap(({ stops }) => stops.map(({ fileId }) => fileId));
	});

for (const name of ["pr-482", "scale/anchors", "scale/patterns"]) {
	test(`uncovered: C1 every changed file of ${name} is on a path or in one group`, async ({
		page,
	}) => {
		await open(page, name);
		const { files }: SnapshotManifest = JSON.parse(
			readFileSync(
				new URL(`../../fixtures/${name}/snapshot-manifest.json`, import.meta.url),
				"utf8",
			),
		);
		const stops = new Set(await stopsOf(page));
		const left = files.map(({ fileId }) => fileId).filter((fileId) => !stops.has(fileId));
		await expect(fallback(page)).toHaveCount(left.length === 0 ? 0 : 1);
		expect((await filesIn(page)).sort()).toEqual(left.sort());
	});
}

test("uncovered: C4 with every changed file on a path, there is no group", async ({ page }) => {
	await open(page, "pr-482");
	await expect(navigator(page).locator("[data-file]").first()).toBeVisible();
	await expect(fallback(page)).toHaveCount(0);
});

test("uncovered: C3 C6 a review with no path says so once, and opens each file from Plan", async ({
	page,
}) => {
	await openMadeUp(page);
	expect(await stopsOf(page)).toEqual([]);
	await expect(navigator(page).getByText(/This review has no (path|route)/)).toHaveCount(1);
	await expect(navigator(page)).toContainText("review all 7 files here, by owner.");
	await expect(navigator(page).locator("ol")).toHaveCount(0);
	expect(await rows(page)).toEqual([
		"API 0 of 2 reviewed",
		"f_routes",
		"f_server",
		"Jobs 0 of 3 reviewed",
		"f_queue_test",
		"f_queue",
		"f_retry",
		"Several owners 0 of 1 reviewed",
		"f_shared",
		"No owner 0 of 1 reviewed",
		"f_readme",
	]);
	for (const fileId of inOrder) {
		await row(page, fileId).click();
		await opened(page, fileId);
	}
});

test("uncovered: a review with no path and no changed file says only that", async ({ page }) => {
	await openMadeUp(page, { files: [] });
	await expect(navigator(page)).toContainText("This review has no route.");
	await expect(fallback(page)).toHaveCount(0);
});

test("uncovered: C5 a mark counts in its own group and in no other", async ({ page }) => {
	await openMadeUp(page);
	await row(page, "f_queue").click();
	await button(page, "Mark & next").click();
	await expect(page.locator(".review-progress")).toContainText("1 of 7");
	expect((await rows(page)).filter((words) => words?.includes(" of "))).toEqual([
		"API 0 of 2 reviewed",
		"Jobs 1 of 3 reviewed",
		"Several owners 0 of 1 reviewed",
		"No owner 0 of 1 reviewed",
	]);
});

test("uncovered: C9 each filter leaves only the rows and the groups it matches", async ({
	page,
}) => {
	await openMadeUp(page);
	const search = page.getByRole("searchbox", { name: "Search files and behavior" });
	await button(page, "Tests").click();
	await expect.poll(() => rows(page)).toEqual(["Jobs 0 of 3 reviewed", "f_queue_test"]);
	await button(page, "Tests").click();
	await search.fill("src/api");
	await expect.poll(() => rows(page)).toEqual(["API 0 of 2 reviewed", "f_routes", "f_server"]);
	await search.fill("no such file");
	await expect(navigator(page)).toContainText("No file matches here.");
	await expect(fallback(page)).toHaveCount(0);
	await search.fill("");
	await row(page, "f_readme").click();
	await button(page, "Mark & next").click();
	await expect(page.locator(".review-progress")).toContainText("1 of 7");
	await button(page, "Unreviewed").click();
	await expect.poll(() => filesIn(page)).toEqual(inOrder.slice(0, -1));
	expect((await rows(page)).some((words) => words?.startsWith("No owner"))).toBe(false);
});

test("uncovered: C8 Mark & next goes down the groups, and reaches each file once", async ({
	page,
}) => {
	await openMadeUp(page);
	await button(page, "Open the first unreviewed file").click();
	for (const fileId of inOrder) {
		await opened(page, fileId);
		await button(page, "Mark & next").click();
	}
	await expect(page.locator(".review-progress")).toContainText("7 of 7");
});

test("uncovered: C7 C8 after the last stop, the first file of the groups opens and isn't reviewed", async ({
	page,
}) => {
	await open(page, "scale/patterns");
	const stops = [...new Set(await stopsOf(page))];
	expect(stops.length).toBeGreaterThan(0);
	const [first = ""] = await filesIn(page);
	await button(page, "Open the first unreviewed file").click();
	for (const fileId of stops) {
		await opened(page, fileId);
		await button(page, "Mark & next").click();
	}
	await opened(page, first);
	await expect(row(page, first)).toBeInViewport();
	await expect(row(page, first)).not.toContainText("reviewed");
});

test("uncovered: C11 with owners that contradict each other, Plan opens with one group", async ({
	page,
}) => {
	await openMadeUp(page, { systems: [] });
	expect(await rows(page)).toEqual([
		"No owner 0 of 7 reviewed",
		"f_readme",
		...inOrder.slice(0, -1),
	]);
});

test("uncovered: C12 the arrow keys reach every file, as one stop for Tab", async ({ page }) => {
	await open(page, "scale/patterns");
	const all = await filesIn(page);
	expect(all.length).toBeGreaterThan(300);
	const count = await fallback(page).getByRole("treeitem").count();
	await expect(fallback(page).locator("[tabindex='0']")).toHaveCount(1);
	await fallback(page).locator("[tabindex='0']").focus();
	await page.keyboard.press("Home");
	const seen: Array<string> = [];
	for (let index = 0; index < count; index += 1) {
		const id = await page.evaluate(() => document.activeElement?.getAttribute("data-file"));
		if (id) {
			seen.push(id);
		}
		await page.keyboard.press("ArrowDown");
	}
	expect(seen).toEqual(all);
});

/** Adds 3,250 files with no link to the open review. */
async function addFiles(page: Page): Promise<void> {
	const large = reviewOf(...Array.from({ length: 10 }, () => Array.from({ length: 65 }, () => 5)));
	await page.evaluate((more) => {
		const store: unknown = window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("review");
		const reviews = store as { state: { review: { manifest: SnapshotManifest } } };
		const { state } = reviews;
		const { manifest } = state.review;
		const added = {
			...manifest,
			snapshotId: "snap_large",
			systems: [...manifest.systems, ...more.systems],
			subsystems: [...manifest.subsystems, ...more.subsystems],
			files: [...manifest.files, ...more.files],
		};
		reviews.state = { ...state, review: { ...state.review, manifest: added } };
	}, large);
	await expect(page.locator(".review-progress")).toContainText("of 3268");
}

test("uncovered: C12 a long list in pages opens its first page while a path's file is open", async ({
	page,
}) => {
	await open(page, "pr-482", "&file=file_executor");
	await expect(page.locator(".diff-path")).toBeVisible();
	// The list isn't on the page yet, so it has pages from its first moment.
	await page.evaluate(() => {
		const store: unknown = window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("lists");
		(store as { showPages: (shows: boolean) => void }).showPages(true);
	});
	await addFiles(page);
	await expect(navigator(page)).toContainText("Rows 1 to 500 of 3,900");
	await expect(fallback(page).getByRole("treeitem")).toHaveCount(500);
});

test("uncovered: C13 no row shows above the bar of a long list", async ({ page }) => {
	// A lower window lets the bar go with the rows.
	await page.setViewportSize({ width: 1440, height: 900 });
	await open(page, "pr-482");
	await addFiles(page);
	await expect(fallback(page)).toBeVisible();
	const above = await page.locator(".navigator-list").evaluate(async (list) => {
		list.scrollTop = list.scrollHeight / 2;
		await new Promise((done) => {
			requestAnimationFrame(() => requestAnimationFrame(done));
		});
		const box = list.getBoundingClientRect();
		return Array.from(
			{ length: 12 },
			(_, y) =>
				document.elementFromPoint(box.x + 60, box.y + y + 1)?.closest("[role=treeitem]") ?? null,
		).filter((found) => found !== null).length;
	});
	expect(above).toBe(0);
});

for (const viewport of [
	{ width: 1440, height: 900 },
	{ width: 390, height: 844 },
]) {
	test(`uncovered: C13 Plan is usable with no axe violation at ${viewport.width}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await open(page, "scale/patterns");
		await expect(fallback(page)).toBeVisible();
		await page.waitForFunction(() => document.getAnimations().length === 0);
		expect((await new AxeBuilder({ page }).analyze()).violations.map(({ id }) => id)).toEqual([]);
		const wide = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
		);
		expect(wide).toBe(0);
		await fallback(page).locator("[data-file]").first().click();
		await expect(page.locator(".diff-path")).toBeVisible();
	});
}
