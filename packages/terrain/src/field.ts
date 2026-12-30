import { contours } from "d3-contour";

import type { WorldPoint } from "./types";

/**
 * The terrain's height at each node of a grid with one node per world unit, row by row from the
 * back. The node at column 3 and row 2 is the ground point x 3, z 2.
 */
export interface HeightField {
	columns: number;
	rows: number;
	heights: Float32Array;
}

/** One closed line of equal height, as x and z pairs, with the ground box around it. */
export interface ContourRing {
	points: Float32Array;
	minX: number;
	maxX: number;
	minZ: number;
	maxZ: number;
}

/** Every line at one height. A major one is drawn at any scale. */
export interface Contour {
	height: number;
	major: boolean;
	rings: Array<ContourRing>;
}

/** A place on a node that the ground rises to, and how far from it the rise reaches. */
export interface Rise {
	x: number;
	z: number;
	radiusX: number;
	radiusZ: number;
	height: number;
}

const MAJOR_CONTOUR_EVERY = 4;
/** Above 1, a slope that is steepest at the top, so the top is always a local maximum. */
const SLOPE_EXPONENT = 1.5;

/** Calls `visit` with each node a rise reaches and the height it has there. */
function eachNode(
	field: HeightField,
	rise: Rise,
	visit: (index: number, height: number) => void,
): void {
	const firstRow = Math.max(0, Math.ceil(rise.z - rise.radiusZ));
	const lastRow = Math.min(field.rows - 1, Math.floor(rise.z + rise.radiusZ));
	const firstColumn = Math.max(0, Math.ceil(rise.x - rise.radiusX));
	const lastColumn = Math.min(field.columns - 1, Math.floor(rise.x + rise.radiusX));
	for (let row = firstRow; row <= lastRow; row += 1) {
		for (let column = firstColumn; column <= lastColumn; column += 1) {
			const distance = Math.hypot((column - rise.x) / rise.radiusX, (row - rise.z) / rise.radiusZ);
			if (distance < 1) {
				visit(row * field.columns + column, rise.height * (1 - distance) ** SLOPE_EXPONENT);
			}
		}
	}
}

/**
 * Raises flat ground of a size into peaks, then adds the bumps on their slopes. Where two peaks
 * meet, the higher slope wins, so neither raises the other.
 */
export function heightField(
	width: number,
	depth: number,
	peaks: Array<Rise>,
	bumps: Array<Rise>,
): HeightField {
	const field: HeightField = {
		columns: width + 1,
		rows: depth + 1,
		heights: new Float32Array((width + 1) * (depth + 1)),
	};
	const { heights } = field;
	for (const peak of peaks) {
		eachNode(field, peak, (index, height) => {
			heights[index] = Math.max(heights[index] ?? 0, height);
		});
	}
	for (const bump of bumps) {
		eachNode(field, bump, (index, height) => {
			heights[index] = (heights[index] ?? 0) + height;
		});
	}
	return field;
}

/** The point of the terrain above a ground point, between the four nodes around it. */
export function onTerrain(field: HeightField, x: number, z: number): WorldPoint {
	const column = Math.floor(x);
	const row = Math.floor(z);
	const node = (columnStep: number, rowStep: number): number =>
		field.heights[(row + rowStep) * field.columns + column + columnStep] ?? 0;
	const across = x - column;
	const along = z - row;
	const back = node(0, 0) * (1 - across) + node(1, 0) * across;
	const front = node(0, 1) * (1 - across) + node(1, 1) * across;
	return { x, y: back * (1 - along) + front * along, z };
}

function ringOf(ring: Array<Array<number>>): ContourRing {
	const points = new Float32Array(ring.length * 2);
	const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
	for (const [index, [column = 0, row = 0]] of ring.entries()) {
		// d3-contour puts a node's value at the middle of its cell, half a unit past the node.
		const x = column - 0.5;
		const z = row - 0.5;
		points.set([x, z], index * 2);
		box.minX = Math.min(box.minX, x);
		box.maxX = Math.max(box.maxX, x);
		box.minZ = Math.min(box.minZ, z);
		box.maxZ = Math.max(box.maxZ, z);
	}
	return { points, ...box };
}

/** The lines of equal height, one world unit apart, from the lowest. */
export function contoursOf({ columns, rows, heights }: HeightField): Array<Contour> {
	const highest = heights.reduce((most, height) => Math.max(most, height), 0);
	const levels = Array.from({ length: Math.ceil(highest) - 1 }, (_, index) => index + 1);
	return contours()
		.size([columns, rows])
		.thresholds(levels)(Array.from(heights))
		.map(({ value, coordinates }) => ({
			height: value,
			major: value % MAJOR_CONTOUR_EVERY === 0,
			rings: coordinates.flat().map(ringOf),
		}));
}
