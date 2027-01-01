/** A list with more rows than this draws only the ones near the view, or a page of them. */
export const LONG_LIST = 1000;
/** How many rows come and go together. */
export const BLOCK_ROWS = 25;
/** How many rows a page holds. It's a whole number of blocks. */
export const PAGE_ROWS = 500;
/**
 * The tallest a list may get, in CSS pixels. A browser cuts off whatever is past its own limit,
 * and the lowest one is Chromium's on a phone: 2 ** 25 of its screen's pixels, 3 to a CSS pixel.
 */
export const TALLEST_LIST = 10_000_000;

/** Some rows in a row: from the first one up to the one after the last. */
export interface RowSpan {
	from: number;
	to: number;
}

/** What a windowed list has on the page: a row, or the room of the rows that aren't drawn. */
export interface WindowItem {
	/** The row's place in the whole list, or the place of a gap's first row. */
	index: number;
	/** A gap's height, in pixels. */
	gap?: number;
}

export const blockOf = (index: number): number => Math.floor(index / BLOCK_ROWS);

/** Adds up what each block's rows weigh. */
export function blockWeights(count: number, weightOf: (index: number) => number): Array<number> {
	const weights = Array.from({ length: Math.ceil(count / BLOCK_ROWS) }, () => 0);
	for (let index = 0; index < count; index += 1) {
		const block = blockOf(index);
		weights[block] = (weights[block] ?? 0) + weightOf(index);
	}
	return weights;
}

/** The blocks between two heights of the list. Past either end, it's the block at that end. */
export function blocksWithin(heights: Array<number>, top: number, bottom: number): Array<number> {
	const found: Array<number> = [];
	let end = 0;
	for (const [block, height] of heights.entries()) {
		const start = end;
		end += height;
		const isLast = block === heights.length - 1;
		if ((end > top || isLast) && (start < bottom || found.length === 0)) {
			found.push(block);
		}
		if (start >= bottom) {
			break;
		}
	}
	return found;
}

/** The rows of the drawn blocks in order, with one gap for each run of blocks between them. */
export function windowItems(
	count: number,
	drawn: ReadonlySet<number>,
	heights: Array<number>,
): Array<WindowItem> {
	const items: Array<WindowItem> = [];
	let gap: Required<WindowItem> | undefined;
	for (const [block, height] of heights.entries()) {
		const from = block * BLOCK_ROWS;
		if (drawn.has(block)) {
			gap = undefined;
			items.push(...rowItems({ from, to: Math.min(count, from + BLOCK_ROWS) }));
		} else if (gap === undefined) {
			gap = { index: from, gap: height };
			items.push(gap);
		} else {
			gap.gap += height;
		}
	}
	return items;
}

/** Every row of a span, drawn. */
export const rowItems = ({ from, to }: RowSpan): Array<WindowItem> =>
	Array.from({ length: to - from }, (_, offset) => ({ index: from + offset }));

/** The page that holds a row, or the last one when the list is shorter. */
export function pageAt(count: number, index: number): RowSpan {
	const last = Math.max(0, count - 1);
	const from = Math.floor(Math.min(index, last) / PAGE_ROWS) * PAGE_ROWS;
	return { from, to: Math.min(count, from + PAGE_ROWS) };
}

/** The nearest stop on each side of a row. The stops are in order. */
export function stopsAround(stops: Array<number>, index: number): Array<number> {
	const before = stops.findLast((stop) => stop < index);
	const after = stops.find((stop) => stop > index);
	return [before, after].filter((stop) => stop !== undefined);
}

/**
 * Where a key goes in a list that is one stop for Tab: up and down by one, and Home and End to its
 * ends. Any other key goes nowhere, and one with a modifier stays the browser's.
 */
export function rowAfterKey(
	event: Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">,
	index: number,
	count: number,
): number | undefined {
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
		return undefined;
	}
	const last = count - 1;
	return new Map([
		["ArrowDown", Math.min(last, index + 1)],
		["ArrowUp", Math.max(0, index - 1)],
		["Home", 0],
		["End", last],
	]).get(event.key);
}
