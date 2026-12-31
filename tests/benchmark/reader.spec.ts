import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { cpus } from "node:os";

import { expect, test as base } from "@playwright/test";
import type { Page } from "@playwright/test";

import type { Anchor, FilePatch, PatchLine, SnapshotManifest } from "../../packages/contracts/src";
import { contextDigest, resolveAnchor } from "../../packages/review/src";
import type { TerrainLayout } from "../../packages/terrain/src";
import { reviewOf } from "../../packages/terrain/src/test-support";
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

/** Where Linux keeps the machine's model. A device with no such firmware has no file. */
const LINUX_MODEL = "/sys/devices/virtual/dmi/id/product_name";

/** The machine's model and processor. Never its name, its user or a path. */
function machine(): string {
	const processor = cpus()[0]?.model ?? "an unknown processor";
	let model: string = process.platform;
	if (process.platform === "darwin") {
		model = execFileSync("sysctl", ["-n", "hw.model"], { encoding: "utf8" }).trim();
	} else if (existsSync(LINUX_MODEL)) {
		model = readFileSync(LINUX_MODEL, "utf8").trim();
	}
	return `${model}, ${processor}`;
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
	report("p95 frame time", p95(frames), budgets.p95FrameTime, { unit: " ms", digits: 1 });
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

test("heavy: a diff of 5,000 lines", async ({ page }) => {
	await open(page);
	const kinds: Array<PatchLine["kind"]> = ["context", "removed", "added"];
	const lines = Array.from({ length: 5000 }, (_, index) => ({
		kind: kinds[index % kinds.length] ?? "context",
		text: `const value${index} = compute(${index});\n`,
	}));
	const time = await page.evaluate(async (given) => {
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
	await expect(
		page.getByRole("region", { name: "Code diff" }).locator("tr[data-line]"),
	).toHaveCount(lines.length);
	report("diff of 5,000 lines", time, heavyBudgets.diff, { unit: " ms" });
});

declare global {
	interface Window {
		/** How long each layout took from its request to its answer, in ms, and what it held. */
		layoutAnswers: Array<{ time: number; regions: number; files: number }>;
	}
}
