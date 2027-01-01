import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	shallowRef,
	watch,
	watchPostEffect,
} from "vue";
import type { ShallowRef } from "vue";

import {
	blockOf,
	blocksWithin,
	blockWeights,
	LONG_LIST,
	pageAt,
	rowItems,
	stopsAround,
	TALLEST_LIST,
	windowItems,
} from "../review/row-window";
import type { RowSpan, WindowItem } from "../review/row-window";
import { useListsStore } from "../stores/lists";

/** What the page draws first, before it knows the list's place. */
const FIRST_BLOCKS = [0, 1, 2];
/** How much is drawn past each edge of the view, as a part of the view's height. */
const MARGIN = 0.5;
/** The height of a row of one line until one is measured, in pixels. */
const FIRST_UNIT = 24;

/** An element itself, or the one around a text. */
export const elementAt = (node: Node | null): Element | null =>
	node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : (node?.parentElement ?? null);

/** The row that holds a place in a list, from the `data-at` that each of its rows has. */
export function rowAt(list: HTMLElement | null, node: Node | null): number | undefined {
	const row = elementAt(node)?.closest<HTMLElement>("[data-at]");
	return row && list?.contains(row) ? Number(row.dataset.at) : undefined;
}

/** The closest part of the page around a list that scrolls. */
function scrollerOf(list: HTMLElement): Element {
	for (let around = list.parentElement; around !== null; around = around.parentElement) {
		if (around !== document.body && /auto|scroll/.test(getComputedStyle(around).overflowY)) {
			return around;
		}
	}
	return document.scrollingElement ?? document.documentElement;
}

const offsetOf = (list: HTMLElement, row: Element): number =>
	row.getBoundingClientRect().top - list.getBoundingClientRect().top;
const sum = (values: Iterable<number>): number =>
	[...values].reduce((all, value) => all + value, 0);

/** What the window shows of a list, in pixels from the list's top. */
interface View {
	top: number;
	bottom: number;
}

/** The first row that shows in a view, and how far down the list it is. */
function firstRowIn(body: HTMLElement, { top, bottom }: View) {
	const rows = body.children;
	const start = body.getBoundingClientRect().top;
	let low = 0;
	let high = rows.length;
	while (low < high) {
		const middle = Math.floor((low + high) / 2);
		if ((rows[middle]?.getBoundingClientRect().bottom ?? 0) - start > top) {
			high = middle;
		} else {
			low = middle + 1;
		}
	}
	let row = rows[low] as HTMLElement | undefined;
	if (row?.dataset.gap !== undefined) {
		row = rows[low + 1] as HTMLElement | undefined;
	}
	const offset = row && offsetOf(body, row);
	return row && offset !== undefined && offset < bottom ? { row, offset } : undefined;
}

/**
 * Draws a long list a part at a time: the blocks of rows near the view, or one page of them when
 * the reviewer asked for pages. A short list is drawn whole.
 *
 * A block also stays while it holds the focus, a row that has to be kept, or the next place that
 * Tab goes to from either. The browser then keeps the focus, the selection and the order of Tab by
 * itself, since their elements never leave.
 *
 * @param list What holds the rows and nothing else. Each row, and each gap, has its place in the
 * whole list as `data-at`. What belongs to a row, like a note below it, has the same one.
 */
export function useWindowedRows(
	list: Readonly<ShallowRef<HTMLElement | null>>,
	given: {
		/** The whole list. Another array is another list. */
		rows: () => ReadonlyArray<unknown>;
		/** How tall a row is about, in rows of one line. */
		weightOf: (index: number) => number;
		/** The rows that stay on the page. */
		kept: () => Array<number>;
		/** The rows that Tab stops at, in order. */
		stops: () => Array<number>;
		/** The list has another width, so a row can be as tall as never before. */
		resized?: () => void;
	},
) {
	const lists = useListsStore();
	const count = computed(() => given.rows().length);
	const isLong = computed(() => count.value > LONG_LIST);

	const weights = computed(() => (isLong.value ? blockWeights(count.value, given.weightOf) : []));
	/** The height of a row that weighs 1. It's measured once for each width, so gaps hold still. */
	const unit = ref(FIRST_UNIT);
	let isUnitKnown = false;
	/** The height of each block that was on the page. */
	const measured = new Map<number, number>();
	const heights = (): Array<number> =>
		weights.value.map((weight, block) => measured.get(block) ?? weight * unit.value);

	/** Whether a browser would cut the list off if it were all on one page. */
	const isTooTall = computed(() => sum(weights.value) * unit.value > TALLEST_LIST);
	const isPaged = computed(() => isLong.value && (lists.showsPages || isTooTall.value));
	/** A row of the open page. */
	const pageRow = ref(0);
	const span = computed((): RowSpan =>
		isPaged.value ? pageAt(count.value, pageRow.value) : { from: 0, to: count.value },
	);

	const inView = shallowRef(FIRST_BLOCKS);
	const focused = ref<number>();
	/** The row that something last went to. */
	const wanted = ref<number>();
	const drawn = computed(() => {
		const stops = given.stops();
		const places = [focused.value, wanted.value, ...given.kept()].filter(
			(index) => index !== undefined,
		);
		const ends = [stops[0], stops.at(-1)].filter((index) => index !== undefined);
		const around = places.flatMap((index) => stopsAround(stops, index));
		return new Set([...inView.value, ...[...places, ...ends, ...around].map(blockOf)]);
	});
	const items = computed((): Array<WindowItem> =>
		isLong.value && !isPaged.value
			? windowItems(count.value, drawn.value, heights())
			: rowItems(span.value),
	);

	let scroller: Element | undefined;
	/** The first row in view and how far down the list it is, which a change above it must not move. */
	let held: { row: HTMLElement; offset: number } | undefined;
	let width = 0;

	function viewOf(body: HTMLElement): View {
		const box = scroller === document.scrollingElement ? undefined : scroller;
		const edges = box?.getBoundingClientRect();
		const start = body.getBoundingClientRect().top;
		return {
			top: Math.max(0, edges?.top ?? 0) - start,
			bottom: Math.min(window.innerHeight, edges?.bottom ?? window.innerHeight) - start,
		};
	}

	function measure(body: HTMLElement): void {
		const starts: Array<{ block?: number; top: number }> = [];
		let block: number | undefined;
		for (const row of body.children as HTMLCollectionOf<HTMLElement>) {
			const isGap = row.dataset.gap !== undefined;
			const at = blockOf(Number(row.dataset.at));
			if (isGap || at !== block) {
				starts.push({ block: isGap ? undefined : at, top: row.getBoundingClientRect().top });
				block = isGap ? undefined : at;
			}
		}
		const { bottom } = body.getBoundingClientRect();
		for (const [index, start] of starts.entries()) {
			if (start.block !== undefined) {
				measured.set(start.block, (starts[index + 1]?.top ?? bottom) - start.top);
			}
		}
		if (!isUnitKnown && measured.size > 0) {
			isUnitKnown = true;
			unit.value =
				sum(measured.values()) / sum([...measured.keys()].map((at) => weights.value[at] ?? 0));
		}
	}

	/** Notes what the view shows, and has the blocks near it drawn. */
	function look(): void {
		const body = list.value;
		if (!isLong.value || body === null || body.getClientRects().length === 0) {
			return;
		}
		const view = viewOf(body);
		held = firstRowIn(body, view);
		if (!isPaged.value) {
			const room = (view.bottom - view.top) * MARGIN;
			const next = blocksWithin(heights(), view.top - room, view.bottom + room);
			if (next.join() !== inView.value.join()) {
				inView.value = next;
			}
		}
	}

	/** Takes in the rows' real heights before the browser paints, and keeps the view's text in place. */
	function settle(): void {
		const body = list.value;
		if (!isLong.value || body === null || body.getClientRects().length === 0) {
			return;
		}
		scroller = scrollerOf(body);
		const now = body.getBoundingClientRect().width;
		if (now !== width) {
			width = now;
			measured.clear();
			isUnitKnown = false;
			given.resized?.();
		}
		measure(body);
		// At its very top a page stays there, as it does with the browser's own correction.
		if (held?.row.isConnected && body.contains(held.row) && scroller.scrollTop > 0) {
			const shift = offsetOf(body, held.row) - held.offset;
			if (shift !== 0) {
				scroller.scrollTop += shift;
			}
		}
		look();
	}

	watch(given.rows, () => measured.clear());
	watch(isPaged, async () => {
		// The row being read is on the page that opens, and is drawn when the pages go.
		const row = held?.row;
		const top = row?.getBoundingClientRect().top ?? 0;
		pageRow.value = wanted.value = rowAt(list.value, row ?? null) ?? 0;
		// A list that gets this much shorter moves the page too, so the row's place says by how far.
		held = undefined;
		await nextTick();
		if (row?.isConnected && scroller) {
			scroller.scrollTop += row.getBoundingClientRect().top - top;
			look();
		}
	});

	const onScroll = ({ target }: Event): void => {
		// It's the document or a part of it that scrolled.
		if ((target as Node).contains(list.value)) {
			look();
		}
	};
	/**
	 * While the focus moves on, no element has it, and a row it goes to may not leave in between. A
	 * window that loses the focus keeps its focused element, and so does this.
	 */
	const onFocus = ({ type, relatedTarget }: FocusEvent): void => {
		const next = type === "focusout" ? (relatedTarget as Node | null) : null;
		focused.value = rowAt(list.value, next ?? document.activeElement);
	};
	let observer: ResizeObserver | undefined;
	watchPostEffect((onCleanup) => {
		const body = list.value;
		if (body === null) {
			return;
		}
		observer = new ResizeObserver(settle);
		// No browser has to report the size of a part of a table.
		observer.observe(body.closest("table") ?? body);
		body.addEventListener("focusin", onFocus);
		body.addEventListener("focusout", onFocus);
		onCleanup(() => {
			observer?.disconnect();
			body.removeEventListener("focusin", onFocus);
			body.removeEventListener("focusout", onFocus);
		});
	});
	onMounted(() => {
		// Not before, since what's kept can depend on what this gives back.
		watch([items, list], settle, { flush: "post" });
		settle();
		// It sees the scrolling of every part of the page that holds the list.
		document.addEventListener("scroll", onScroll, { capture: true, passive: true });
		window.addEventListener("resize", settle);
	});
	onBeforeUnmount(() => {
		document.removeEventListener("scroll", onScroll, { capture: true });
		window.removeEventListener("resize", settle);
	});

	/**
	 * Does something with a part of a row, like giving it the focus, and draws the row first.
	 *
	 * @param part What matches the part, right after what matches the row.
	 */
	async function reach(
		index: number,
		part: string,
		act: (element: HTMLElement) => void,
	): Promise<void> {
		const find = () =>
			list.value?.querySelector<HTMLElement>(`[data-at="${index}"]:not([data-gap])${part}`);
		if (!find()) {
			wanted.value = index;
			pageRow.value = index;
			await nextTick();
		}
		const element = find();
		if (element) {
			act(element);
			look();
		}
	}
	/** Opens the page that holds a row, from its start. */
	async function turnTo(index: number): Promise<void> {
		pageRow.value = index;
		held = undefined;
		await nextTick();
		const first = list.value?.firstElementChild;
		if (first) {
			const covered = Number.parseFloat(getComputedStyle(first).scrollMarginBlockStart);
			const edge = scroller?.getBoundingClientRect().top ?? 0;
			if (first.getBoundingClientRect().top < Math.max(0, edge) + covered) {
				first.scrollIntoView({ block: "start", behavior: "instant" });
			}
		}
	}

	return {
		items,
		/** The rows that the list has for now: a page of them, or all. */
		span,
		count,
		isLong,
		isPaged,
		isTooTall,
		reach,
		turnTo,
		/** The first row in view. */
		firstInView: (): number => rowAt(list.value, held?.row ?? null) ?? span.value.from,
	};
}
