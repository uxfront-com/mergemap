import { expect, test } from "vitest";

import { placeLabels } from "./map-labels";
import type { Label } from "./map-labels";

const area = { width: 400, height: 300 };
const label = (key: string, x: number, y: number, fields: Partial<Label> = {}): Label => ({
	key,
	x,
	y,
	width: 100,
	height: 20,
	leads: false,
	...fields,
});

test("a label goes above its point, and below it at the top edge", () => {
	const places = placeLabels([label("middle", 200, 150), label("top", 200, 5)], area);
	expect(places.get("middle")).toEqual({ left: 150, top: 120 });
	expect(places.get("top")).toEqual({ left: 150, top: 15 });
});

test("a label at the side stays inside the area", () => {
	const places = placeLabels([label("left", 3, 150), label("right", 398, 60)], area);
	expect(places.get("left")?.left).toBe(0);
	expect(places.get("right")?.left).toBe(300);
});

test("no two of 60 crowded labels overlap, and the first one given has its place", () => {
	const labels = Array.from({ length: 60 }, (_, index) =>
		label(`${index}`, 40 + ((index * 67) % 320), 30 + ((index * 41) % 240)),
	);
	const places = [...placeLabels(labels, area)];
	expect(places[0]?.[0]).toBe("0");
	expect(places.length).toBeGreaterThan(3);
	expect(places.length).toBeLessThan(60);
	for (const [index, [, a]] of places.entries()) {
		for (const [, b] of places.slice(index + 1)) {
			const apart = Math.abs(a.left - b.left) >= 100 || Math.abs(a.top - b.top) >= 20;
			expect(apart).toBe(true);
		}
	}
});

test("only a label that leads may cover another point", () => {
	// A point on each side of the first one leaves its label no clear place.
	const around = [
		label("above", 200, 130),
		label("below", 200, 170),
		label("before", 160, 150),
		label("after", 240, 150),
		label("above and before", 160, 125),
		label("above and after", 240, 125),
		label("below and before", 160, 175),
		label("below and after", 240, 175),
	];
	expect(placeLabels([label("one", 200, 150), ...around], area).has("one")).toBe(false);
	const leading = label("one", 200, 150, { leads: true });
	expect(placeLabels([leading, ...around], area).get("one")).toEqual({ left: 150, top: 120 });
});

test("a crowded label slides along its point, where its other places have none", () => {
	const around = [130, 170].flatMap((y) => [160, 300].map((x) => label(`${x} ${y}`, x, y)));
	const beside = [label("before", 160, 150), label("after", 240, 150)];
	const places = placeLabels([label("one", 200, 150), ...around, ...beside], area);
	expect(places.get("one")).toEqual({ left: 175, top: 120 });
});
