/** A point on screen and the size of its label, in CSS pixels. */
export interface Label {
	key: string;
	x: number;
	y: number;
	width: number;
	height: number;
	/** Whether it may cover other points, as the one a person points at does. */
	leads: boolean;
}

/** Where a label's top left corner goes. */
export interface LabelPlace {
	left: number;
	top: number;
}

/** From a point's center to its label, and the free room around a point that no label covers. */
const POINT_GAP = 10;
const POINT_ROOM = 7;
/** How much of a label is before its point when it slides, from all of it to none. */
const SLIDES = [1, 0.875, 0.75, 0.625, 0.375, 0.25, 0.125, 0];
/** The least room between two labels. */
const LABEL_GAP = 2;

interface Box extends LabelPlace {
	width: number;
	height: number;
}

const overlap = (a: Box, b: Box): boolean =>
	a.left < b.left + b.width + LABEL_GAP &&
	b.left < a.left + a.width + LABEL_GAP &&
	a.top < b.top + b.height + LABEL_GAP &&
	b.top < a.top + a.height + LABEL_GAP;

const isWithin = ({ left, top, width, height }: Box, area: Pick<Box, "width" | "height">) =>
	left >= 0 && top >= 0 && left + width <= area.width && top + height <= area.height;

/**
 * Places labels beside their points, inside an area and never over one another. The first ones
 * given get their place first, and one with no room is left out.
 */
export function placeLabels(
	labels: Array<Label>,
	area: { width: number; height: number },
): Map<string, LabelPlace> {
	const points = labels.map(({ key, x, y }) => ({
		key,
		box: {
			left: x - POINT_ROOM,
			top: y - POINT_ROOM,
			width: 2 * POINT_ROOM,
			height: 2 * POINT_ROOM,
		},
	}));
	const placed = new Map<string, Box>();
	for (const { key, x, y, width, height, leads } of labels) {
		const size = { width, height };
		const center = Math.max(0, Math.min(x - width / 2, area.width - width));
		const [above, beside, below] = [y - POINT_GAP - height, y - height / 2, y + POINT_GAP];
		const [before, after] = [x - POINT_GAP - width, x + POINT_GAP];
		const candidates: Array<Box> = [
			{ ...size, left: center, top: above },
			{ ...size, left: center, top: below },
			{ ...size, left: after, top: beside },
			{ ...size, left: before, top: beside },
			{ ...size, left: after, top: above },
			{ ...size, left: before, top: above },
			{ ...size, left: after, top: below },
			{ ...size, left: before, top: below },
			// Slid along its point, for a crowded map. It still touches the room around the point.
			...SLIDES.flatMap((slide) => [
				{ ...size, left: x - width * slide, top: above },
				{ ...size, left: x - width * slide, top: below },
				{ ...size, left: after, top: y - height * slide },
				{ ...size, left: before, top: y - height * slide },
			]),
		];
		const free = candidates.filter(
			(box) => isWithin(box, area) && ![...placed.values()].some((other) => overlap(box, other)),
		);
		const clear = free.find(
			(box) => !points.some((point) => point.key !== key && overlap(box, point.box)),
		);
		const box = clear ?? (leads ? free[0] : undefined);
		if (box !== undefined) {
			placed.set(key, box);
		}
	}
	return new Map([...placed].map(([key, { left, top }]) => [key, { left, top }]));
}
