/**
 * Moves the focus along a long list that is one stop for Tab: up and down by one, and Home and End
 * to its ends. The list keeps `tabindex="0"` on the item that has the focus.
 *
 * @param items What matches the list's items, inside the element that listens.
 * A key with a modifier stays the browser's.
 */
export function stepTo(event: KeyboardEvent, items: string): void {
	const list = event.currentTarget as HTMLElement;
	const from = event.target as HTMLElement;
	if (!from.matches(items) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
		return;
	}
	const all = [...list.querySelectorAll<HTMLElement>(items)];
	const at = all.indexOf(from);
	const next = new Map([
		["ArrowDown", at + 1],
		["ArrowUp", at - 1],
		["Home", 0],
		["End", all.length - 1],
	]).get(event.key);
	if (next !== undefined) {
		event.preventDefault();
		all[next]?.focus();
	}
}
