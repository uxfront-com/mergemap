import { expect, test } from "vitest";

import { contoursOf, heightField, onTerrain } from "./field";

const peak = { x: 20, z: 14, radiusX: 10, radiusZ: 8, height: 9 };

test("each ring around a lone peak is centered on it", () => {
	const contours = contoursOf(heightField(40, 30, [peak], []));

	expect(contours.map(({ height }) => height)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
	expect(contours.filter(({ major }) => major).map(({ height }) => height)).toEqual([4, 8]);
	for (const { rings } of contours) {
		expect(rings).toHaveLength(1);
		for (const { minX, maxX, minZ, maxZ } of rings) {
			expect((minX + maxX) / 2).toBeCloseTo(peak.x, 5);
			expect((minZ + maxZ) / 2).toBeCloseTo(peak.z, 5);
		}
	}
});

test("two peaks that meet don't raise each other", () => {
	const lower = { ...peak, x: 26, height: 5 };
	const { heights, columns } = heightField(40, 30, [peak, lower], []);

	expect(heights[peak.z * columns + peak.x]).toBe(9);
	expect(heights[lower.z * columns + lower.x]).toBe(5);
});

test("flat ground has no contours", () => {
	expect(contoursOf(heightField(40, 30, [], []))).toEqual([]);
});

test("a point between nodes stands between their heights", () => {
	const field = heightField(40, 30, [peak], []);
	const from = onTerrain(field, 22, 14).y;
	const to = onTerrain(field, 23, 14).y;

	expect(onTerrain(field, 20, 14)).toEqual({ x: 20, y: 9, z: 14 });
	expect(onTerrain(field, 22.25, 14).y).toBeCloseTo(from * 0.75 + to * 0.25, 5);

	const back = onTerrain(field, 22.25, 15).y;
	const front = onTerrain(field, 22.25, 16).y;
	expect(front).toBeLessThan(back);
	expect(onTerrain(field, 22.25, 15.25).y).toBeCloseTo(back * 0.75 + front * 0.25, 5);
});

test("a ring is closed, and its box is the one around its points", () => {
	const rings = contoursOf(heightField(40, 30, [peak], [])).flatMap((contour) => contour.rings);
	for (const { points, ...box } of rings) {
		const xs = [...points].filter((_, index) => index % 2 === 0);
		const zs = [...points].filter((_, index) => index % 2 === 1);
		expect([xs.at(-1), zs.at(-1)]).toEqual([xs[0], zs[0]]);
		expect(box.minX).toBeCloseTo(Math.min(...xs), 5);
		expect(box.maxX).toBeCloseTo(Math.max(...xs), 5);
		expect(box.minZ).toBeCloseTo(Math.min(...zs), 5);
		expect(box.maxZ).toBeCloseTo(Math.max(...zs), 5);
	}
});
