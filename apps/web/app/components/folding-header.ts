import { onBeforeUnmount, onMounted, ref } from "vue";
import type { ShallowRef } from "vue";

import { foldHeader } from "../review/header-fold";

/** The most of the window a folded header may keep. One with a long title in large text needs more. */
const MOST_KEPT = 0.5;

type Part = Readonly<ShallowRef<HTMLElement | null>>;

/**
 * Folds the page's sticky header down to its title, where the style sheet makes it stick. The
 * browser does the folding, from the variables this keeps on the header's parent:
 *
 * - `--header-fold` is how far above the page's edge the header sticks.
 * - `--header-cover` is how much of the page's top it covers there.
 *
 * A header that would still cover too much then doesn't stick at all.
 *
 * Only a header opened part-way down folds by script, until it's folded again.
 */
export function useFoldingHeader(header: Part, title: Part) {
	const isFolded = ref(false);
	let height = 0;
	let travel = 0;
	let openedAt = 0;
	/** Where the page was last seen. A browser scrolls to what Tab reaches before it says so. */
	let position = 0;

	function follow(): void {
		position = window.scrollY;
		const fold = foldHeader(position, travel, openedAt);
		openedAt = fold.openedAt;
		isFolded.value = travel > 0 && fold.folded === travel;
		const above = openedAt > 0 ? fold.folded : travel;
		const style = header.value?.parentElement?.style;
		style?.setProperty("--header-fold", `${above}px`);
		style?.setProperty("--header-cover", `${height - above}px`);
	}
	function measure(): void {
		if (header.value === null || title.value === null) {
			return;
		}
		header.value.style.position = "";
		const box = header.value.getBoundingClientRect();
		const above = title.value.getBoundingClientRect().top - box.top;
		if (box.height - above > window.innerHeight * MOST_KEPT) {
			header.value.style.position = "static";
		}
		const isSticky = getComputedStyle(header.value).position === "sticky";
		height = isSticky ? box.height : 0;
		travel = isSticky ? above : 0;
		follow();
	}
	/** Opens the header where the page is, and moves the page along, so its text stays under it. */
	function open(): void {
		// Right after a scroll, the page may not have been seen yet where it is.
		const from = [position, window.scrollY].find((y) => foldHeader(y, travel, openedAt).folded > 0);
		if (from !== undefined) {
			openedAt = from - foldHeader(from, travel, openedAt).folded;
			window.scrollTo({ top: openedAt, behavior: "instant" });
			follow();
		}
	}

	let observer: ResizeObserver | undefined;
	onMounted(() => {
		observer = new ResizeObserver(measure);
		if (header.value !== null) {
			observer.observe(header.value, { box: "border-box" });
		}
		window.addEventListener("scroll", follow, { passive: true });
		// A window can get too low for a sticky header without changing the header's size.
		window.addEventListener("resize", measure);
	});
	onBeforeUnmount(() => {
		observer?.disconnect();
		window.removeEventListener("scroll", follow);
		window.removeEventListener("resize", measure);
	});

	return { isFolded, open };
}
