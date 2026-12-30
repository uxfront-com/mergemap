const controls = [
	"a[href]",
	"button:not(:disabled)",
	"input:not(:disabled)",
	"select:not(:disabled)",
	"textarea:not(:disabled)",
	"summary",
	"[tabindex]",
]
	.map((control) => `${control}:not([tabindex="-1"])`)
	.join();

/** A region that scrolls takes focus, so the arrow keys can scroll it. */
const scrolls = (element: Element): boolean =>
	element.scrollHeight > element.clientHeight &&
	["auto", "scroll"].includes(getComputedStyle(element).overflowY);

/**
 * Keeps Tab and Shift+Tab inside an element. Call it with the element's `keydown`. A native modal
 * dialog makes the page inert, but Tab past its last control still leaves for the page's `<body>`.
 */
export function keepTabInside(event: KeyboardEvent): void {
	if (event.key !== "Tab") {
		return;
	}
	const root = event.currentTarget as HTMLElement;
	const stops = [...root.querySelectorAll<HTMLElement>("*")].filter(
		(element) => (element.matches(controls) || scrolls(element)) && element.checkVisibility(),
	);
	const [from, to] = event.shiftKey ? [stops.at(0), stops.at(-1)] : [stops.at(-1), stops.at(0)];
	if (document.activeElement === from || !stops.some((stop) => stop === document.activeElement)) {
		event.preventDefault();
		to?.focus();
	}
}
