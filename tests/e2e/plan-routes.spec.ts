import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { madeUpCommand } from "../../apps/web/app/review/live-support";
import { linked, linkedReview } from "../../apps/web/app/review/route-test-support";
import { files } from "../../packages/api/src/made-up-review";
import { tabTo } from "./keyboard";

// Plan and the steps of a route: on the recorded reviews, and on a made-up command's review whose
// routes share a file. A test's number is the criterion's in the plan.

const flowkit = "/reviews/pr-482/review-changes?view=plan";
const live = "/reviews/rev_1/review-changes?view=plan";
const sizes = [
	["wide page", { width: 1440, height: 900 }],
	["phone", { width: 390, height: 844 }],
] as const;
const questionOf = (path: string) => `What does the change to ${path} lead to?`;
const unanalyzed =
	"Some changed files weren't analyzed whole, so a file that leads to one of these routes may be missing.";

const navigator = (page: Page) => page.getByRole("navigation", { name: "Review navigator" });
const route = (page: Page, id: string) => navigator(page).locator(`[data-route="${id}"]`);
const question = (page: Page, id: string) => route(page, id).locator("h3 button");
/** The steps that show. The files on no route are listed after them. */
const rows = (page: Page) => navigator(page).locator("[data-route] [data-file]");
const bar = (page: Page) => page.getByRole("group", { name: "Steps of the route" });
const stop = (page: Page) => page.locator(".route-stop");
const code = (page: Page) => page.getByRole("region", { name: "Code diff" });
const button = (page: Page | Locator, name: string) =>
	page.getByRole("button", { name, exact: true });
const cited = (page: Page) => code(page).locator("tr[data-cited]");
const parameter = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);

async function open(page: Page, address: string): Promise<void> {
	await page.goto(address);
	await expect(page.locator(".review-columns")).toBeVisible();
	await expect(page.getByText("Loading the diff…")).toHaveCount(0);
}
async function expectStep(page: Page, step: number, count: number, fileId: string) {
	await expect(bar(page)).toContainText(`Step ${step} of ${count}`);
	await expect.poll(() => parameter(page, "file")).toBe(fileId);
}
/** Serves the page as the command does, over a made-up review. */
async function serve(page: Page, review?: Awaited<ReturnType<typeof linkedReview>>): Promise<void> {
	const command = await madeUpCommand(review);
	await page.route("**/*", async (handled) => {
		const request = handled.request();
		const { pathname, search } = new URL(request.url());
		if (request.isNavigationRequest()) {
			const response = await handled.fetch();
			const body = (await response.text()).replace(
				'name="mergemap-provider" content="recorded"',
				'name="mergemap-provider" content="local"',
			);
			await handled.fulfill({ response, body });
		} else if (pathname.startsWith("/api/")) {
			const answer = await command.fetchAs("user_1")(`${pathname}${search}`, {
				method: request.method(),
				headers: { "content-type": request.headers()["content-type"] ?? "" },
				body: request.postData() ?? undefined,
			});
			await handled.fulfill({
				status: answer.status,
				contentType: "application/json",
				body: await answer.text(),
			});
		} else {
			await handled.continue();
		}
	});
}
const violations = async (page: Page) => {
	await page.waitForFunction(() => document.getAnimations().length === 0);
	return (await new AxeBuilder({ page }).analyze()).violations.map(({ id, nodes }) => [
		id,
		nodes.map(({ html }) => html),
	]);
};
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

test("plan: C1 a live review lists its routes, and the open one's steps with their reasons", async ({
	page,
}) => {
	await serve(page, await linkedReview());
	await open(page, live);
	await expect(navigator(page)).toContainText("3 routes");
	for (const name of ["first", "second", "third"]) {
		await expect(question(page, `route_file_${name}`)).toContainText(questionOf(`src/${name}.ts`));
	}
	await expect(rows(page)).toHaveCount(3);
	await question(page, `route_${linked.second}`).click();
	await expect(rows(page)).toHaveCount(3);
	for (const [index, reason] of [
		"The change touches this file.",
		"src/second.ts now imports this file.",
		"This file imports src/changed.ts. The change leaves this test alone.",
	].entries()) {
		await expect(rows(page).nth(index)).toContainText(reason);
	}
});

test("plan: C3 a teaching route and an automatic one say so in words", async ({ page }) => {
	await open(page, flowkit);
	await expect(question(page, "path_retry")).toContainText("Teaching route");
	await expect(navigator(page).getByText("Teaching route", { exact: true })).toHaveCount(1);
	await expect(navigator(page).getByText("Automatic", { exact: true })).toHaveCount(4);
	await open(page, `${flowkit}&path=route_file_notify&file=file_notify`);
	await expect(stop(page)).toContainText("Automatic");
});

for (const [size, viewport] of sizes) {
	test(`plan: C4 the bar steps both ways by pointer and by keyboard, on a ${size}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await open(page, `${flowkit}&path=route_file_attempt_badge`);
		const stops = await rows(page).evaluateAll((all) =>
			all.map((row) => row.getAttribute("data-file") ?? ""),
		);
		const at = (step: number) => expectStep(page, step, 15, stops[step - 1] ?? "");
		// The button that gives way hands its focus on, also where the navigator gives way too.
		await button(bar(page), "Go to step 1").click();
		await at(1);
		await expect(page.locator(".reader")).toBeVisible();
		await expect(button(bar(page), "Previous step")).toBeDisabled();
		await expect(button(bar(page), "Next step")).toBeFocused();

		await button(bar(page), "Next step").click();
		await at(2);
		await expect(button(bar(page), "Next step")).toBeFocused();
		await page.keyboard.press("Enter");
		await at(3);
		await expect(button(bar(page), "Next step")).toBeFocused();
		await button(bar(page), "Previous step").click();
		await at(2);
		await expect(button(bar(page), "Previous step")).toBeFocused();
		await page.keyboard.press("Enter");
		await at(1);
		await expect(button(bar(page), "Next step")).toBeFocused();
	});
}

test("plan: C4 the last step leads to the next route, and the last route's to none", async ({
	page,
}) => {
	await serve(page, await linkedReview());
	await open(page, `${live}&path=route_${linked.second}&file=${linked.test}`);
	await expectStep(page, 3, 3, linked.test);
	await button(bar(page), "Next route").click();
	await expectStep(page, 1, 3, linked.third);
	expect(parameter(page, "path")).toBe(`route_${linked.third}`);
	await expect(button(bar(page), "Next step")).toBeFocused();
	await page.keyboard.press("Enter");
	await expectStep(page, 2, 3, files.changed);
	await page.keyboard.press("Enter");
	await expectStep(page, 3, 3, linked.test);
	await expect(button(bar(page), "Next route")).toBeDisabled();
	await expect(button(bar(page), "Previous step")).toBeFocused();
});

test("plan: C4 Plan shows the open step in its list, and no other view has steps", async ({
	page,
}) => {
	await open(page, `${flowkit}&path=path_retry&file=file_migration`);
	const current = navigator(page).locator('[aria-current="step"]');
	await expect(current).toHaveAttribute("data-file", "file_migration");
	await expect(current).toBeInViewport();
	await question(page, "path_retry").click();
	await expect(question(page, "path_retry")).toHaveAttribute("aria-expanded", "false");
	await expect(rows(page)).toHaveCount(0);
	await expectStep(page, 18, 18, "file_migration");
	await button(navigator(page), "Tree").click();
	await expect(bar(page)).toHaveCount(0);
	await expect(stop(page)).toHaveCount(0);
});

test("plan: C4 the chosen question folds its steps, and the bar still has them", async ({
	page,
}) => {
	await open(page, `${flowkit}&path=route_file_notify`);
	const chosen = route(page, "route_file_notify");
	for (const isOpen of [false, true]) {
		await question(page, "route_file_notify").click();
		await expect(question(page, "route_file_notify")).toHaveAttribute(
			"aria-expanded",
			String(isOpen),
		);
		await expect(chosen.locator("ol")).toHaveCount(isOpen ? 1 : 0);
		await expect(chosen).toHaveAttribute("aria-current", "true");
		await expect(button(bar(page), "Go to step 1")).toBeVisible();
	}
	// A step is said from the bar, and no longer once a file opens from the list.
	const status = page.locator(".review-status");
	await button(bar(page), "Go to step 1").click();
	await expect(status).toContainText("Step 1 of");
	await chosen.locator("[data-file]").nth(1).click();
	await expect(bar(page)).toContainText("Step 2 of");
	await expect(status).toBeEmpty();
});

test("plan: C5 Execution depends on Storage, going there and coming back", async ({ page }) => {
	await open(page, `${flowkit}&path=route_file_notify&file=file_scheduler`);
	const dependence = "Execution depends on Storage.";
	await expectStep(page, 6, 11, "file_scheduler");
	const link = stop(page).locator('[data-edge="edge_scheduler_database"]');
	await expect(link).toContainText(dependence);
	for (const step of [7, 8, 9, 10]) {
		await button(bar(page), "Next step").click();
		await expect(bar(page)).toContainText(`Step ${step} of 11`);
	}
	await expectStep(page, 10, 11, "file_database");
	await expect(link).toHaveText(/^\s*Link that led here: scheduler\.ts imports database\.ts/);
	await expect(link).toContainText(dependence);
	for (const step of [9, 8, 7, 6]) {
		await button(bar(page), "Previous step").click();
		await expect(bar(page)).toContainText(`Step ${step} of 11`);
	}
	await expect(link).toHaveText(/^\s*scheduler\.ts imports database\.ts/);
	await expect(link).toContainText(dependence);
	await expect(stop(page)).not.toContainText("Storage depends on Execution");
});

test("plan: C6 more links than three are folded, with their number", async ({ page }) => {
	await open(page, `${flowkit}&path=path_retry&file=file_executor`);
	const summary = stop(page).locator("summary");
	const count = Number.parseInt((await summary.textContent())?.trim() ?? "", 10);
	expect(count).toBeGreaterThan(3);
	await expect(stop(page).locator("li").first()).toBeHidden();
	await summary.click();
	await expect(stop(page).locator("li:visible")).toHaveCount(count);
});

test("plan: C7 what the routes can't tell is said once for all, and at the step it's about", async ({
	page,
}) => {
	await serve(page, await linkedReview());
	await open(page, `${live}&path=route_${linked.first}&file=${files.changed}`);
	await expect(page.getByText(unanalyzed)).toHaveCount(1);
	const unsure = "The analysis isn't sure that src/changed.ts imports src/lost.ts.";
	await expect(stop(page)).toContainText(unsure);
	await button(bar(page), "Previous step").click();
	await expectStep(page, 1, 3, linked.first);
	await expect(page.getByText(unsure)).toHaveCount(0);

	// A gap of the whole route is under its question.
	const untested = await linkedReview();
	const { manifest } = untested;
	const edges = manifest.edges.filter(({ id }) => id !== "edge_test");
	await page.unrouteAll();
	await serve(page, { ...untested, manifest: { ...manifest, edges } });
	await open(page, live);
	await expect(route(page, `route_${linked.first}`)).toContainText(
		"No test or check was found on this route.",
	);
});

test("plan: C9 a finished route says what's left outside it, and a shared file counts once", async ({
	page,
}) => {
	await serve(page, await linkedReview());
	await open(page, `${live}&path=route_${linked.first}&file=${linked.first}`);
	const progress = page.locator(".review-progress");
	await expect(progress).toHaveText("0 of 6 reviewed");
	await button(page, "Mark & next").click();
	await expect(progress).toHaveText("1 of 6 reviewed");
	await expectStep(page, 2, 3, files.changed);
	await expect(page.locator(".review-status")).not.toContainText("Every changed file");
	await button(page, "Mark & next").click();
	// It's on all three routes, and adds one.
	await expect(progress).toHaveText("2 of 6 reviewed");
	const finished =
		"Every changed file on this route is reviewed. 4 changed files outside it aren't reviewed.";
	await expect(page.locator(".review-status")).toContainText(finished);
	await expect(question(page, `route_${linked.second}`)).toContainText("1 of 2 reviewed");
	await question(page, `route_${linked.first}`).click();
	await expect(route(page, `route_${linked.first}`)).toContainText("2 of 2 reviewed");
	await expect(route(page, `route_${linked.first}`)).toContainText(finished);
	await expect(page.locator("body")).not.toContainText(/review is (done|finished|complete)/i);
});

test("earlier: C12 an earlier step of the open route comes before another route", async ({
	page,
}) => {
	await serve(page, await linkedReview());
	await open(page, `${live}&path=route_${linked.first}&file=${files.changed}`);
	await expectStep(page, 2, 3, files.changed);
	await button(page, "Mark & next").click();
	await expectStep(page, 1, 3, linked.first);
	expect(parameter(page, "path")).toBe(`route_${linked.first}`);
	// With the whole route reviewed, another one opens.
	await button(page, "Mark & next").click();
	await expectStep(page, 1, 3, linked.second);
});

test("plan: C11 the chosen route stays, and a shared file opens at its line", async ({ page }) => {
	await serve(page, await linkedReview());
	await open(page, `${live}&path=route_${linked.first}&file=${files.changed}`);
	const shared = rows(page).nth(1);
	await shared.click();
	await expect(cited(page)).toHaveAttribute("data-line", /new-1$/);
	await question(page, `route_${linked.second}`).click();
	await expect(cited(page)).toHaveAttribute("data-line", /new-4$/);

	// Tree opens the file again with no line, and Plan goes back to the route's.
	await button(navigator(page), "Tree").click();
	await navigator(page).locator(`[data-file=${files.lost}]`).click();
	await navigator(page).locator(`[data-file=${files.changed}]`).click();
	await expect(cited(page)).toHaveCount(0);
	await button(navigator(page), "Plan").click();
	await expect.poll(() => parameter(page, "path")).toBe(`route_${linked.second}`);
	await expect(cited(page)).toHaveAttribute("data-line", /new-4$/);

	// The third route has no line here, so the one of the second goes.
	await question(page, `route_${linked.third}`).click();
	await expect.poll(() => parameter(page, "line")).toBeNull();
	await expect(cited(page)).toHaveCount(0);

	await question(page, `route_${linked.second}`).click();
	await rows(page).first().click();
	await expectStep(page, 1, 3, linked.second);
	await button(page, "Mark & next").click();
	await expectStep(page, 2, 3, files.changed);
	expect(parameter(page, "path")).toBe(`route_${linked.second}`);
	await expect(cited(page)).toHaveAttribute("data-line", /new-4$/);

	// Overview goes on with the same route, too.
	await page.getByRole("link", { name: "Overview" }).click();
	await page.getByRole("link", { name: "Review next file" }).click();
	await expectStep(page, 2, 3, files.changed);
	expect(parameter(page, "path")).toBe(`route_${linked.second}`);
	await expect(cited(page)).toHaveAttribute("data-line", /new-4$/);
});

test("plan: C12 a reload opens the same step, and Back the one before", async ({ page }) => {
	await open(page, `${flowkit}&path=route_file_notify&file=file_notify`);
	await button(bar(page), "Next step").click();
	await expectStep(page, 2, 11, "file_executor");
	await button(bar(page), "Next step").click();
	await expect(bar(page)).toContainText("Step 3 of 11");
	const third = parameter(page, "file");
	await page.reload();
	await expect(bar(page)).toContainText("Step 3 of 11");
	expect(parameter(page, "file")).toBe(third);
	await page.goBack();
	await expectStep(page, 2, 11, "file_executor");
});

/** The list of the changed files that no route has a step for. */
const uncovered = (page: Page) =>
	navigator(page).getByRole("tree", { name: "Files not on a route" }).locator("[data-file]");

test("plan: C13 a review with no route says so, and lists every changed file", async ({ page }) => {
	await serve(page);
	await open(page, live);
	await expect(navigator(page)).toContainText("This review has no route, so review all 3 files");
	await expect(navigator(page).locator("[data-route]")).toHaveCount(0);
	await expect(bar(page)).toHaveCount(0);
	await expect(uncovered(page)).toHaveCount(3);
	await uncovered(page).first().click();
	await expect(code(page)).toBeVisible();
});

test("plan: C13 the files on no route come after the routes, every one of them", async ({
	page,
}) => {
	await open(page, "/reviews/scale%2Fanchors/review-changes?view=plan");
	await expect(navigator(page)).toContainText("2 routes");
	await expect(uncovered(page)).toHaveCount(9);
});

test("plan: a search leaves the routes that match, and says how many steps do", async ({
	page,
}) => {
	await open(page, flowkit);
	await page.getByRole("searchbox", { name: "Search files and behavior" }).fill("notify");
	await expect(navigator(page)).toContainText("2 of 5 routes");
	await expect(rows(page)).toHaveCount(1);
	await expect(question(page, "route_file_notify")).toContainText("1 step matches");
	await expect(question(page, "route_file_attempt_badge")).toHaveCount(0);
});

for (const [size, viewport] of sizes) {
	test(`plan: C15 a route is chosen, followed and read by keyboard alone, on a ${size}`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport);
		await serve(page, await linkedReview());
		await open(page, live);
		expect(await violations(page)).toEqual([]);
		await tabTo(page, question(page, `route_${linked.second}`));
		await page.keyboard.press("Enter");
		await expect(question(page, `route_${linked.second}`)).toHaveAttribute("aria-expanded", "true");
		await expect(question(page, `route_${linked.second}`)).toBeFocused();
		await expect(question(page, `route_${linked.second}`)).toBeInViewport();
		expect(await violations(page)).toEqual([]);

		await tabTo(page, button(bar(page), "Go to step 1"));
		await page.keyboard.press("Enter");
		await expectStep(page, 1, 3, linked.second);
		await page.keyboard.press("Enter");
		await expectStep(page, 2, 3, files.changed);
		// The bar has one status, so a step and a mark are never said twice.
		await expect(page.locator(".review-bar").getByRole("status")).toHaveText(
			/^\s*Step 2 of 3: changed\.ts\s*$/,
		);
		await expect(stop(page)).toContainText("The analysis isn't sure that src/changed.ts imports");
		await expect(page.getByText("Loading the diff…")).toHaveCount(0);
		expect(await violations(page)).toEqual([]);
		await page.keyboard.press("Shift+Tab");
		await expect(button(bar(page), "Previous step")).toBeFocused();
		await page.keyboard.press("Enter");
		await expectStep(page, 1, 3, linked.second);
		expect(await violations(page)).toEqual([]);
	});
}

test("plan: C15 text at 200% in a wide font fits a phone with a step open", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	for (const address of [
		`${flowkit}&path=route_file_attempt_badge`,
		`${flowkit}&path=route_file_notify&file=file_scheduler`,
	]) {
		await open(page, address);
		await page.addStyleTag({
			content:
				'html { font-size: 200% } body, button, input { font-family: Verdana, "DejaVu Sans" !important }',
		});
		await expect
			.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
			.toBeLessThanOrEqual(0);
		const cut = await page
			.locator(".route-steps button, .route-stop, .plan-question")
			.evaluateAll((parts) =>
				parts.filter((part) => part.getBoundingClientRect().right > innerWidth + 1).map(String),
			);
		expect(cut).toEqual([]);
	}
});
