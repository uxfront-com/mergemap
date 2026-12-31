import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// What the map shows of the test files, and how it words what it draws. The number is the
// criterion's, and the rest of each is in `../live-graph.test.ts`.

const changes = "/reviews/pr-482/review-changes";
/** The one test of the recorded review. */
const testFile = "file_executor_test";

const map = (page: Page) => page.getByRole("region", { name: "Impact map" });
const points = (page: Page) => map(page).locator(".impact-map-point");
const tool = (page: Page, name: string) =>
	map(page).locator(".impact-map-tools").getByRole("button", { name, exact: true });
const status = (page: Page) => map(page).getByRole("status");
const testPoint = (page: Page) => map(page).getByRole("button", { name: "executor.test.ts" });

async function open(page: Page, address: string): Promise<void> {
	await page.goto(address);
	await expect(points(page).first()).toBeAttached();
}

test("C9 a closed list says what each look of a line means", async ({ page }) => {
	await open(page, changes);
	const legend = map(page).locator("details", { hasText: "What the lines mean" });
	await expect(legend.getByRole("listitem")).toHaveCount(0);
	await legend.locator("summary").press("Enter");
	await expect(legend.getByRole("listitem")).toHaveText([
		"The arrow points at what's used",
		"Confirmed",
		"Not confirmed, or unknown on the head",
		"Added by this change",
		"Removed by this change",
		"Its evidence changed",
		"No mark: unchanged, or not known to have changed",
		"Thicker: connected to what's selected",
	]);
	const shapes = await legend
		.locator(".map-legend-mark")
		.evaluateAll((marks) => marks.map((mark) => mark.getAttribute("d")));
	expect(new Set(shapes).size).toBe(3);
});

test("C10 the map hides the tests until they're asked for, and keeps the choice", async ({
	page,
}) => {
	await open(page, `${changes}?file=file_executor`);
	await tool(page, "Center selection").click();
	await expect(points(page)).toHaveCount(17);
	await expect(testPoint(page)).toHaveCount(0);
	const hidden = map(page).locator("details", { hasText: "Connections not drawn" });
	await hidden.locator("summary").click();
	await expect(hidden).toContainText("With a test file, which the map hides");

	const toggle = tool(page, "Show test files");
	await expect(toggle).toHaveAttribute("aria-pressed", "false");
	await toggle.press("Enter");
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await expect(points(page)).toHaveCount(18);
	await expect(testPoint(page)).toHaveCount(1);
	await expect(hidden).not.toContainText("With a test file");

	await page.reload();
	await expect(points(page).first()).toBeAttached();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await tool(page, "Center selection").click();
	await expect(points(page)).toHaveCount(18);
	// Overview has a map of its own, and one choice stands for both.
	await page.getByRole("link", { name: "Overview" }).click();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
});

declare global {
	interface Window {
		/** How many dots the map's last drawing has. */
		mapDots: number;
	}
}

test("C10 the canvas itself has a dot for each point shown, and none for a hidden test", async ({
	page,
}) => {
	await page.addInitScript(() => {
		window.mapDots = 0;
		const { prototype } = CanvasRenderingContext2D;
		const { fillRect, arc } = prototype;
		// Each drawing fills its background once, first.
		prototype.fillRect = function firstOfDrawing(...given) {
			window.mapDots = 0;
			fillRect.apply(this, given);
		};
		prototype.arc = function countedDot(...given) {
			window.mapDots += 1;
			arc.apply(this, given);
		};
	});
	const dots = () => page.evaluate(() => window.mapDots);
	await open(page, `${changes}?file=file_executor`);
	await tool(page, "Center selection").click();
	for (const count of [17, 18, 17]) {
		await expect(points(page)).toHaveCount(count);
		await expect.poll(dots).toBe(count);
		await tool(page, "Show test files").click();
	}
});

test("C11 the tests come and go on the same layout, and nothing else moves", async ({ page }) => {
	const workers: Array<string> = [];
	page.on("worker", (worker) => workers.push(worker.url()));
	await open(page, `${changes}?file=file_executor`);
	await tool(page, "Center selection").click();
	await expect(points(page)).toHaveCount(17);
	const places = () =>
		points(page).evaluateAll((buttons) =>
			buttons.map((button) => [button.getAttribute("aria-label"), button.getAttribute("style")]),
		);
	const before = await places();
	await tool(page, "Show test files").click();
	await expect(points(page)).toHaveCount(18);
	expect(await places()).toEqual(expect.arrayContaining(before));
	await tool(page, "Show test files").click();
	await expect(points(page)).toHaveCount(17);
	expect(await places()).toEqual(before);
	expect(workers).toHaveLength(1);
});

test("C12 Tree and the totals have every file, whatever the map hides", async ({ page }) => {
	await open(page, `${changes}?file=${testFile}`);
	await page.getByRole("button", { name: "Mark & next", exact: true }).click();
	const progress = page.locator(".review-progress");
	const navigator = page.getByRole("navigation", { name: "Review navigator" });
	await navigator.getByRole("button", { name: "Tree" }).click();
	for (const isShown of ["false", "true"]) {
		await expect(tool(page, "Show test files")).toHaveAttribute("aria-pressed", isShown);
		await expect(progress).toContainText("1 of 18");
		await expect(navigator.getByRole("tree")).toContainText("executor.test.ts");
		await tool(page, "Show test files").click();
	}
});

test("C13 an open test that's hidden is named, and the map goes to its closest owner", async ({
	page,
}) => {
	await open(page, `${changes}?file=${testFile}&scope=file`);
	await expect(status(page)).toHaveText(
		/^\s*executor\.test\.ts is a test, and the map hides tests\.\s+Show test files\s*$/,
	);
	await expect(testPoint(page)).toHaveCount(0);
	const stage = await map(page).locator(".impact-map-stage").boundingBox();
	const owner = map(page).getByRole("button", { name: "Execution, 6 files, 1 test hidden" });
	const isInMiddle = async () => {
		const box = await owner.boundingBox();
		return (
			box !== null &&
			stage !== null &&
			Math.abs(box.x + box.width / 2 - stage.x - stage.width / 2) < 2 &&
			Math.abs(box.y + box.height / 2 - stage.y - stage.height / 2) < 2
		);
	};
	await tool(page, "Center selection").click();
	await expect.poll(isInMiddle).toBe(true);
	await expect(owner).toHaveAttribute("aria-current", "true");
	expect(new URL(page.url()).searchParams.get("file")).toBe(testFile);

	await status(page).getByRole("button", { name: "Show test files" }).press("Enter");
	await expect(testPoint(page)).toHaveAttribute("aria-current", "true");
	await expect(status(page)).toHaveText("");
	await expect(tool(page, "Show test files")).toBeFocused();
	expect(new URL(page.url()).searchParams.get("file")).toBe(testFile);
});
