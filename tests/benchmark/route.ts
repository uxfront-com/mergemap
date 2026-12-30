import type { Page } from "@playwright/test";

import type { RouteBudgets } from "./budgets";

/** What a Playwright project sets for the route. */
export interface RouteOptions {
	/** How many times slower than the machine's own processor the page runs. */
	slowdown: number;
	budgets: RouteBudgets;
}

/** One input of the route. A place is in CSS pixels, from the middle of the map. */
type Step =
	| { type: "pointerdown" | "pointermove" | "pointerup"; x: number; y: number; shiftKey: boolean }
	| { type: "wheel"; deltaY: number };

const DRAG_MOVES = 80;
const DRAG_RADIUS = 60;
const WHEEL_STEPS = 45;
const WHEEL_DELTA = 25;

/** A drag round a circle, so the map ends near where it began. With Shift it pans, or else it orbits. */
function drag(shiftKey: boolean): Array<Step> {
	const moves = Array.from({ length: DRAG_MOVES }, (_, index): Step => {
		const angle = ((index + 1) / DRAG_MOVES) * 2 * Math.PI;
		return {
			type: "pointermove",
			x: DRAG_RADIUS * (Math.cos(angle) - 1),
			y: DRAG_RADIUS * Math.sin(angle),
			shiftKey,
		};
	});
	return [
		{ type: "pointerdown", x: 0, y: 0, shiftKey },
		...moves,
		{ type: "pointerup", x: 0, y: 0, shiftKey },
	];
}

const wheel = (steps: number, deltaY: number): Array<Step> =>
	Array.from({ length: steps }, () => ({ type: "wheel", deltaY }));

const orbitAndPan = [...drag(false), ...drag(true)];
const zoomIn = wheel(WHEEL_STEPS, -WHEEL_DELTA);

/** The recorded route: every level turned and moved, and the way back. One step for each frame. */
export const route: Array<Step> = [
	...orbitAndPan,
	...zoomIn,
	...orbitAndPan,
	...zoomIn,
	...orbitAndPan,
	...wheel(2 * WHEEL_STEPS, WHEEL_DELTA),
];

/** What one frame of the route took and showed. */
export interface Frame {
	/** From the start of the step's frame to the start of the next, in ms. */
	time: number;
	/** The page's JavaScript memory, typed arrays included, in bytes. */
	memory: number;
	/** How many points the map had, which tells its level. */
	points: number;
	/** How many labels were visible. */
	labels: number;
	/** How many connections were drawn. */
	edges: number;
}

declare global {
	interface Window {
		/** How often the map was drawn, and how many connections all the drawings had. */
		mapDraws: { draws: number; edges: number };
	}
}

/**
 * Counts the map's drawings on every page opened after this. Each drawing fills its background
 * once, and draws each connection as one curve.
 *
 * @param delay How long each drawing is held up, in ms, to show that a slower map fails.
 */
export async function countDraws(page: Page, delay: number): Promise<void> {
	await page.addInitScript((held) => {
		window.mapDraws = { draws: 0, edges: 0 };
		const { prototype } = CanvasRenderingContext2D;
		const { fillRect, bezierCurveTo } = prototype;
		prototype.fillRect = function countedFillRect(...given) {
			window.mapDraws.draws += 1;
			const end = performance.now() + held;
			while (performance.now() < end) {
				// Holds the page up, as slow drawing would.
			}
			fillRect.apply(this, given);
		};
		prototype.bezierCurveTo = function countedCurve(...given) {
			window.mapDraws.edges += 1;
			bezierCurveTo.apply(this, given);
		};
	}, delay);
}

/** Plays the route on the open map, one step in each animation frame, and measures every frame. */
export const play = (page: Page): Promise<Array<Frame>> =>
	page.locator(".impact-map-stage").evaluate(async (stage, steps) => {
		// Chrome alone has it, and no type library does.
		const chrome = performance as Performance & { memory?: { usedJSHeapSize: number } };
		// `memory` is a new object at each read, and one that's kept never changes.
		const usedMemory = (): number => {
			if (chrome.memory === undefined) {
				throw new Error("The browser doesn't report its memory.");
			}
			return chrome.memory.usedJSHeapSize;
		};
		const box = stage.getBoundingClientRect();
		const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
		const send = (step: Step): void => {
			const init = { bubbles: true, cancelable: true };
			if (step.type === "wheel") {
				const at = { clientX: middle.x, clientY: middle.y };
				stage.dispatchEvent(new WheelEvent("wheel", { ...init, ...at, deltaY: step.deltaY }));
				return;
			}
			const { type, x, y, shiftKey } = step;
			const at = { clientX: middle.x + x, clientY: middle.y + y };
			// The mouse's own ID, since the map captures the pointer and no other one exists.
			stage.dispatchEvent(new PointerEvent(type, { ...init, ...at, shiftKey, pointerId: 1 }));
		};

		const frames: Array<Frame> = [];
		await new Promise((resolve) => {
			requestAnimationFrame(resolve);
		});
		for (const step of steps) {
			const start = performance.now();
			const before = window.mapDraws.edges;
			send(step);
			await new Promise((resolve) => {
				requestAnimationFrame(resolve);
			});
			frames.push({
				time: performance.now() - start,
				memory: usedMemory(),
				points: stage.querySelectorAll(".impact-map-point").length,
				labels: stage.querySelectorAll(".impact-map-label.is-placed").length,
				edges: window.mapDraws.edges - before,
			});
		}
		return frames;
	}, route);

/** How often the map is drawn in this many ms, with no input. */
export const drawsAtRest = (page: Page, wait: number): Promise<number> =>
	page.evaluate(async (length) => {
		const before = window.mapDraws.draws;
		await new Promise((resolve) => {
			setTimeout(resolve, length);
		});
		return window.mapDraws.draws - before;
	}, wait);

/** The time that 95% of the frames took at most, in ms. */
export function p95(frames: Array<Frame>): number {
	const times = frames.map(({ time }) => time).sort((a, b) => a - b);
	return times[Math.ceil(times.length * 0.95) - 1] ?? Number.NaN;
}
