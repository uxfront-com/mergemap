/** Where a folding header is. Every distance is in CSS pixels. */
export interface HeaderFold {
	/** How much of it is out of view. */
	folded: number;
	/** The scroll position it folds from: the top of the page, or where the reviewer opened it. */
	openedAt: number;
}

/**
 * Folds a header by the distance scrolled down from where it was open, up to its travel. Scrolling
 * up takes that place along, so an opened header stays open. Once the header is all folded, it
 * opens again at the top of the page alone.
 *
 * @param travel How much of the header can fold.
 */
export function foldHeader(scrollY: number, travel: number, openedAt = 0): HeaderFold {
	// Past either end of the page, a browser may give a position the page doesn't have.
	const position = Math.max(0, scrollY);
	const from = Math.min(openedAt, position);
	const folded = Math.min(position - from, travel);
	return { folded, openedAt: folded === travel ? 0 : from };
}
