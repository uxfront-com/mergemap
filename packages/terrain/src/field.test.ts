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
});
