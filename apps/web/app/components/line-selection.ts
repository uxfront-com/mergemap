import { onBeforeUnmount, onMounted, shallowRef } from "vue";
import type { ShallowRef } from "vue";

import { elementAt, rowAt } from "./windowed-rows";

/** A place in a diff's text: a line, and how many of its characters come before. */
interface TextPlace {
	line: number;
	character: number;
}

/** A place on the page, as a selection's ends are given. */
type Point = [node: Node, offset: number];

/** Finds the place in the lines that a point of the page is at, or the next one of them. */
function placeOf(list: HTMLElement, [node, offset]: Point, count: number): TextPlace {
	if (!list.contains(node)) {
		const around = document.createRange();
		around.selectNode(list);
		const isPast = around.comparePoint(node, offset) > 0;
		return { line: isPast ? count : 0, character: 0 };
	}
	let row: Node | null = node;
	if (node === list) {
		row = list.childNodes[offset] ?? null;
		while (row !== null && row.nodeType !== Node.ELEMENT_NODE) {
			row = row.nextSibling;
		}
		if (row === null) {
			return { line: count, character: 0 };
		}
	}
	const around = elementAt(row)?.closest<HTMLElement>("[data-at]");
	const line = Number(around?.dataset.at ?? 0);
	const code = around?.matches("[data-line]") ? around.querySelector("code") : null;
	if (code === null || code === undefined) {
		// A gap and the count of skipped lines come before their line, and a note after it.
		const isAfter = around?.matches(".code-note") ?? false;
		return { line: isAfter ? line + 1 : line, character: 0 };
	}
	const text = document.createRange();
	text.selectNodeContents(code);
	const side = text.comparePoint(node, offset);
	if (side !== 0) {
		return { line: side < 0 ? line : line + 1, character: 0 };
	}
	text.setEnd(node, offset);
	return { line, character: text.toString().length };
}

/** The text of a selection that runs over lines which aren't on the page. */
function textOf(selection: Selection, list: HTMLElement, lines: ReadonlyArray<string>): string {
	const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
	const range = selection.getRangeAt(0);
	const start: Point = [range.startContainer, range.startOffset];
	const end: Point = [range.endContainer, range.endOffset];
	const from = placeOf(list, start, lines.length);
	const to = placeOf(list, end, lines.length);
	const inside = lines
		.slice(from.line, to.character > 0 ? to.line + 1 : to.line)
		.map((text, index) => {
			const line = from.line + index;
			return text.slice(
				line === from.line ? from.character : 0,
				line === to.line ? to.character : undefined,
			);
		});

	// The browser words what's outside the lines, as it does for any copy.
	const table = list.closest("table") ?? list;
	const outside = document.createRange();
	const wordsOf = (): string => {
		selection.removeAllRanges();
		selection.addRange(outside);
		return selection.toString().trim();
	};
	const parts = [inside.join("\n")];
	if (!table.contains(start[0])) {
		outside.setStart(...start);
		outside.setEndBefore(table);
		parts.unshift(wordsOf());
	}
	if (!table.contains(end[0])) {
		outside.setEnd(...end);
		outside.setStartAfter(table);
		parts.push(wordsOf());
	}
	if (anchorNode !== null && focusNode !== null) {
		selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
	}
	return parts.filter((part) => part !== "").join("\n");
}

/**
 * Follows the selection in the lines of a diff, and completes a copy of it. Lines that aren't drawn
 * have no text on the page, so a copy that runs over them takes its lines from the data.
 *
 * @param list What holds the lines, each in a row with `data-at` and `data-line`.
 * @returns The rows at the two ends of the selection, which have to stay on the page.
 */
export function useLineSelection(
	list: Readonly<ShallowRef<HTMLElement | null>>,
	lines: () => ReadonlyArray<{ text: string }>,
): Readonly<ShallowRef<Array<number>>> {
	const ends = shallowRef<Array<number>>([]);

	function follow(): void {
		const selection = document.getSelection();
		const next = [selection?.anchorNode, selection?.focusNode].flatMap(
			(node) => rowAt(list.value, node ?? null) ?? [],
		);
		if (next.join() !== ends.value.join()) {
			ends.value = next;
		}
	}
	function copy(event: ClipboardEvent): void {
		const selection = document.getSelection();
		const isInField = elementAt(event.target as Node)?.closest("input, textarea");
		if (list.value === null || !selection?.rangeCount || selection.isCollapsed || isInField) {
			return;
		}
		const range = selection.getRangeAt(0);
		const gaps = [...list.value.querySelectorAll("[data-gap]")];
		if (gaps.some((gap) => range.intersectsNode(gap))) {
			const texts = lines().map(({ text }) => text);
			event.clipboardData?.setData("text/plain", textOf(selection, list.value, texts));
			event.preventDefault();
		}
	}
	onMounted(() => {
		document.addEventListener("selectionchange", follow);
		document.addEventListener("copy", copy);
	});
	onBeforeUnmount(() => {
		document.removeEventListener("selectionchange", follow);
		document.removeEventListener("copy", copy);
	});
	return ends;
}
