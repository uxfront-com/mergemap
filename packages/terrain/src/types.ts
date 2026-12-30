/** A point on the ground. */
export interface GroundPoint {
	x: number;
	z: number;
}

/** A point in the terrain's space: `y` is height, and `x` and `z` are the ground. */
export interface WorldPoint extends GroundPoint {
	y: number;
}
