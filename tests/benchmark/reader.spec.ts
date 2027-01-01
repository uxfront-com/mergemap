import { readFileSync } from "node:fs";

import { expect, test as base } from "@playwright/test";
import type { Page } from "@playwright/test";

import type {
	Anchor,
	FilePatch,
	PatchLine,
	ReviewPath,
	SnapshotManifest,
} from "../../packages/contracts/src";
import { contextDigest, resolveAnchor } from "../../packages/review/src";
import type { TerrainLayout } from "../../packages/terrain/src";
import { reviewOf } from "../../packages/terrain/src/test-support";
import { machine } from "../machine";
import { heavyBudgets, IDLE_WAIT, routeBudgets, STALL_LENGTH } from "./budgets";
import { countDraws, drawsAtRest, p95, play } from "./route";
import type { Frame, RouteOptions } from "./route";

const test = base.extend<RouteOptions>({
	slowdown: [1, { option: true }],
	budgets: [routeBudgets.ci, { option: true }],
});

const address = "/reviews/pr-482/review-changes?file=file_scheduler";
const flowkit: SnapshotManifest = JSON.parse(
	readFileSync(new URL("../../fixtures/pr-482/snapshot-manifest.json", import.meta.url), "utf8"),
);
/** The fewest frames the route has to spend at each level. */
const FRAMES_AT_LEVEL = 100;
const MEGABYTE = 1_000_000;

const print = (line: string): void => {
	// oxlint-disable-next-line no-console -- the report is what the benchmark is for.
	console.log(`${test.info().project.name} · ${line}`);
};

/** Prints a result beside its budget, and fails the test when it's over, after every other result. */
function report(
	name: string,
	result: number,
	budget: number | undefined,
	{ unit = "", digits = 0 } = {},
): void {
	const text = `${name}: ${result.toFixed(digits)}${unit}`;
	if (budget === undefined) {
		print(`${text}, no budget`);
		return;
	}
	print(`${text}, budget ${budget}${unit}`);
	expect
		.soft(result, `${test.info().project.name} · ${text} is over its budget of ${budget}${unit}`)
		.toBeLessThanOrEqual(budget);
}

/** The delay asked for on each drawing of the map, in ms. */
function drawingDelay(): number {
	const given = process.env.MERGEMAP_BENCHMARK_DELAY ?? "0";
	const delay = Number(given);
	if (!(delay >= 0 && Number.isFinite(delay))) {
		throw new Error(`MERGEMAP_BENCHMARK_DELAY takes a number of milliseconds, and got "${given}".`);
	}
	return delay;
}

async function open(page: Page): Promise<void> {
	await page.goto(address);
	await expect(page.locator(".impact-map-point").first()).toBeAttached();
	await expect(page.getByRole("region", { name: "Code diff" }).locator("table")).toBeVisible();
}

test("the route over the impact map", async ({ page, browser, channel, slowdown, budgets }) => {
	const delay = drawingDelay();
	await countDraws(page, delay);
	const devtools = await page.context().newCDPSession(page);
	await devtools.send("Emulation.setCPUThrottlingRate", { rate: slowdown });
	await open(page);
	// The recorded review has a test, and the route counts all of its files.
	await page.getByRole("button", { name: "Show test files" }).click();
	await page.getByRole("button", { name: "Reset the map" }).click();

	const frames = await play(page);
	const idleDraws = await drawsAtRest(page, IDLE_WAIT);

	print(`machine: ${machine()}`);
	print(`browser: ${channel ?? "chromium"} ${browser.version()}, with its frame rate limit off`);
	print(
		slowdown === 1
			? "processor: not slowed"
			: `processor: the page's own thread slowed ${slowdown} times, and not the graphics or the layout's worker`,
	);
	if (delay > 0) {
		print(`delay: ${delay} ms added to each drawing`);
	}
	const levels: Array<[string, number]> = [
		["system", flowkit.systems.length],
		["subsystem", flowkit.subsystems.length],
		["file", flowkit.files.length],
	];
	for (const [level, points] of levels) {
		const shown = frames.filter((frame) => frame.points === points);
		const most = (part: "labels" | "edges") => Math.max(0, ...shown.map((frame) => frame[part]));
		print(
			`${level} level: ${shown.length} frames, up to ${most("labels")} labels and ${most("edges")} connections`,
		);
		expect(shown.length, `frames at the ${level} level`).toBeGreaterThanOrEqual(FRAMES_AT_LEVEL);
		expect(most("labels"), `labels at the ${level} level`).toBeGreaterThan(0);
		expect(most("edges"), `connections at the ${level} level`).toBeGreaterThan(0);
	}

	// A page that draws takes and frees memory all the time, so one value means one stale reading.
	const readings = new Set(frames.map(({ memory }) => memory));
	expect(readings.size, "different memory readings on the route").toBeGreaterThan(1);

	const most = (part: keyof Frame) => Math.max(...frames.map((frame) => frame[part]));
	const stalls = frames.filter(({ time }) => time > STALL_LENGTH).length;
	report("p95 frame time", p95(frames.map(({ time }) => time)), budgets.p95FrameTime, {
		unit: " ms",
		digits: 1,
	});
	report(`stalls, frames longer than ${STALL_LENGTH} ms`, stalls, budgets.stalls);
	report(
		"peak memory of the page's JavaScript, without the canvas's pixels",
		most("memory") / MEGABYTE,
		budgets.peakMemory,
		{ unit: " MB", digits: 1 },
	);
	report(`idle draws in ${IDLE_WAIT / 1000} s`, idleDraws, budgets.idleDraws);
});

test("heavy: the layout of 650 subsystems", async ({ page }) => {
	await page.addInitScript(() => {
		const { postMessage } = Worker.prototype;
		window.layoutAnswers = [];
		Worker.prototype.postMessage = function timedPostMessage(message: unknown) {
			const start = performance.now();
			this.addEventListener("message", ({ data }: MessageEvent<{ layout?: TerrainLayout }>) => {
				const time = performance.now() - start;
				const { regions = [], files = [] } = data.layout ?? {};
				window.layoutAnswers.push({ time, regions: regions.length, files: files.length });
			});
			postMessage.call(this, message);
		};
	});
	await open(page);
	const large = reviewOf(...Array.from({ length: 10 }, () => Array.from({ length: 65 }, () => 5)));
	await page.evaluate((review) => {
		const store: unknown = window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("review");
		const reviews = store as { state: { review: { manifest: SnapshotManifest } } };
		const { state } = reviews;
		const manifest = { ...state.review.manifest, ...review, snapshotId: "snap_large" };
		reviews.state = { ...state, review: { ...state.review, manifest } };
	}, large);
	// The first answer is the open review's.
	// It has the whole test's time, so a slow one is reported beside its budget.
	await expect.poll(() => page.evaluate(() => window.layoutAnswers.length), { timeout: 0 }).toBe(2);
	const answer = await page.evaluate(() => window.layoutAnswers[1]);
	expect(answer).toMatchObject({ regions: 10 + 650, files: 3250 });
	report("layout of 650 subsystems", answer?.time ?? Number.NaN, heavyBudgets.layout, {
		unit: " ms",
	});
});

test("heavy: 100 anchors in a 10,000-line file", async () => {
	const lines = Array.from({ length: 10_000 }, (_, index) => `const value${index} = ${index};\n`);
	// The first is past line 3, since a line added at the top changes what's around lines 1 to 3.
	const anchors = await Promise.all(
		Array.from({ length: 100 }, async (_, index): Promise<Anchor> => {
			const line = index * 100 + 51;
			return {
				comparisonId: "cmp_large",
				fileId: "file_large",
				blob: "1".repeat(40),
				state: "current",
				target: {
					kind: "lines",
					side: "new",
					startLine: line,
					endLine: line,
					contextDigest: await contextDigest(lines, line, line),
				},
			};
		}),
	);
	const next = { id: "2".repeat(40), lines: ["// One line more.\n", ...lines] };

	const resolved: Array<Anchor> = [];
	const start = performance.now();
	for (const anchor of anchors) {
		resolved.push(await resolveAnchor(anchor, next));
	}
	const time = performance.now() - start;

	expect(resolved).toEqual(
		anchors.map(({ target, ...anchor }) => {
			const line = (target.kind === "lines" ? target.startLine : 0) + 1;
			return { ...anchor, blob: next.id, target: { ...target, startLine: line, endLine: line } };
		}),
	);
	report("100 anchors in 10,000 lines", time, heavyBudgets.anchors, { unit: " ms" });
});

/** The sizes of the long lists. */
const DIFF_LINES = 50_000;
const TREE_FILES = 3250;
/** Shows a diff of this many lines in place of the open one, and gives how long that took, in ms. */
function showLongDiff(page: Page, count: number): Promise<number> {
	const kinds: Array<PatchLine["kind"]> = ["context", "removed", "added"];
	const lines = Array.from({ length: count }, (_, index) => ({
		kind: kinds[index % kinds.length] ?? "context",
		text: `const value${index} = compute(${index});\n`,
	}));
	return page.evaluate(async (given) => {
		const store: unknown = window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("patch");
		const patches = store as { state: { status: "ready"; patch: FilePatch } };
		const { patch } = patches.state;
		const content = {
			kind: "hunks" as const,
			hunks: [{ oldStart: 1, newStart: 1, lines: given }],
		};
		await new Promise((resolve) => {
			requestAnimationFrame(resolve);
		});
		const start = performance.now();
		patches.state = { status: "ready", patch: { ...patch, content } };
		// The page draws after the first of these frames starts, and the second starts once it has.
		for (let frame = 0; frame < 2; frame += 1) {
			await new Promise((resolve) => {
				requestAnimationFrame(resolve);
			});
		}
		return performance.now() - start;
	}, lines);
}
/** Shows a review of 3,250 files in place of the open one. */
async function showLongTree(page: Page): Promise<void> {
	const large = reviewOf(...Array.from({ length: 10 }, () => Array.from({ length: 65 }, () => 5)));
	await page.evaluate((review) => {
		const store: unknown = window
			.useNuxtApp()
			.vueApp.config.globalProperties.$pinia._s.get("review");
		const reviews = store as { state: { review: { manifest: SnapshotManifest } } };
		const { state } = reviews;
		const manifest = { ...state.review.manifest, ...review, snapshotId: "snap_large" };
		reviews.state = { ...state, review: { ...state.review, manifest } };
	}, large);
	await expect(page.locator(".review-progress")).toContainText(`of ${TREE_FILES}`);
}
/** Opens Tree, and gives how long that took, in ms. */
const openTree = (page: Page): Promise<number> =>
	page.getByRole("button", { name: "Tree", exact: true }).evaluate(async (button) => {
		const start = performance.now();
		button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		do {
			for (let frame = 0; frame < 2; frame += 1) {
				await new Promise((resolve) => {
					requestAnimationFrame(resolve);
				});
			}
		} while (
			document.querySelector('[role=tree][aria-label="Changed files"] [role=treeitem]') === null
		);
		return performance.now() - start;
	});

test("heavy: a diff of 50,000 lines", async ({ page }) => {
	await open(page);
	const time = await showLongDiff(page, DIFF_LINES);
	const table = page.getByRole("region", { name: "Code diff" }).locator("table.code");
	// Each line is a row, and so are the header and the finding on the file's recorded line.
	await expect
		.poll(async () => Number(await table.getAttribute("aria-rowcount")))
		.toBeGreaterThan(DIFF_LINES);
	report("diff of 50,000 lines", time, heavyBudgets.diff, { unit: " ms" });
});

test("heavy: Tree with 3,250 files", async ({ page }) => {
	await open(page);
	await showLongTree(page);
	// The map's layout runs beside the page, and would be timed with it.
	await expect(page.getByText("Drawing the map…")).toHaveCount(0, { timeout: 0 });
	const time = await openTree(page);
	const last = page.getByRole("tree", { name: "Changed files" }).getByRole("treeitem").last();
	await expect(last).toHaveAttribute("aria-setsize", /./);
	report("Tree with 3,250 files", time, heavyBudgets.tree, { unit: " ms" });
});

/** The routes of a large review: as many as one with 170 entry points has, each this long. */
const ROUTES = 170;
const ROUTE_STEPS = 92;
/** Gives the open review these routes, in place of its own. */
const showRoutes = (page: Page): Promise<void> =>
	page.evaluate(
		([count, length]) => {
			const store: unknown = window
				.useNuxtApp()
				.vueApp.config.globalProperties.$pinia._s.get("review");
			const reviews = store as {
				state: { review: { manifest: SnapshotManifest; paths: Array<ReviewPath> } };
			};
			const { state } = reviews;
			const { comparison, files } = state.review.manifest;
			const paths = Array.from({ length: count }, (_, route): ReviewPath => ({
				id: `route_${route}`,
				question: `What does the change to src/entry-${route}.ts lead to?`,
				origin: "deterministic",
				edgeIds: [],
				stops: Array.from({ length }, (__, step) => {
					const { fileId = "", newBlob } = files[(route + step) % files.length] ?? {};
					return {
						fileId,
						anchor: {
							comparisonId: comparison.id,
							fileId,
							blob: newBlob ?? "0".repeat(40),
							state: "current",
							target: { kind: "file" },
						},
						reason: `src/entry-${route}.ts imports this file.`,
					};
				}),
			}));
			reviews.state = { ...state, review: { ...state.review, paths } };
		},
		[ROUTES, ROUTE_STEPS] as const,
	);
/** Opens Plan, and gives how long that took, in ms. */
const openPlan = (page: Page): Promise<number> =>
	page.getByRole("button", { name: "Plan", exact: true }).evaluate(async (button) => {
		const start = performance.now();
		button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		do {
			for (let frame = 0; frame < 2; frame += 1) {
				await new Promise((resolve) => {
					requestAnimationFrame(resolve);
				});
			}
		} while (document.querySelector("[data-route]") === null);
		return performance.now() - start;
	});

test(`heavy: Plan with ${ROUTES} routes`, async ({ page }) => {
	await open(page);
	await openTree(page);
	await showRoutes(page);
	await expect(page.getByText("Drawing the map…")).toHaveCount(0, { timeout: 0 });
	const time = await openPlan(page);
	const plan = page.getByRole("navigation", { name: "Review navigator" });
	await expect(plan.locator("[data-route]")).toHaveCount(ROUTES);
	await expect(plan).toContainText(`${ROUTES} routes`);
	await expect(plan.locator("[data-file]")).toHaveCount(ROUTE_STEPS);
	report(`Plan with ${ROUTES} routes`, time, heavyBudgets.plan, { unit: " ms" });
});

/** How many steps take a list from its top to its bottom. */
const SCROLL_STEPS = 600;

for (const [name, show, scroller] of [
	["a diff of 50,000 lines", (page: Page) => showLongDiff(page, DIFF_LINES), ".reader"],
	[
		"Tree with 3,250 files",
		async (page: Page) => {
			await showLongTree(page);
			await openTree(page);
		},
		".navigator-list",
	],
] as const) {
	test(`the route down ${name}`, async ({ page, slowdown, budgets }) => {
		const devtools = await page.context().newCDPSession(page);
		await open(page);
		await show(page);
		await expect(page.getByText("Drawing the map…")).toHaveCount(0, { timeout: 0 });
		await devtools.send("Emulation.setCPUThrottlingRate", { rate: slowdown });
		const times = await page.locator(scroller).evaluate(async (list, steps) => {
			const by = list.scrollHeight / steps;
			const taken: Array<number> = [];
			list.scrollTop = 0;
			await new Promise((resolve) => {
				requestAnimationFrame(resolve);
			});
			for (let step = 0; step < steps; step += 1) {
				const start = performance.now();
				list.scrollTop += by;
				await new Promise((resolve) => {
					requestAnimationFrame(resolve);
				});
				taken.push(performance.now() - start);
			}
			return taken;
		}, SCROLL_STEPS);
		report("p95 frame time", p95(times), budgets.p95FrameTime, {
			unit: " ms",
			digits: 1,
		});
	});
}

declare global {
	interface Window {
		/** How long each layout took from its request to its answer, in ms, and what it held. */
		layoutAnswers: Array<{ time: number; regions: number; files: number }>;
	}
}
