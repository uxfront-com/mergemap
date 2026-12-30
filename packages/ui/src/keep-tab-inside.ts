const controls =
	':is(a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, [tabindex]):not([tabindex="-1"])';

/** What else the browser stops at. */
const otherStops =
	'[contenteditable]:not([contenteditable="false"]), summary, iframe, audio[controls], video[controls]';

const isVisible = (element: Element): boolean =>
	element.checkVisibility({ visibilityProperty: true });

/** The controls in an element that a person can use, in order. */
export const controlsIn = (root: ParentNode): Array<HTMLElement> =>
	[...root.querySelectorAll<HTMLElement>(controls)].filter(isVisible);

/** A region that scrolls takes focus, so the arrow keys can scroll it. */
const scrolls = (element: Element): boolean =>
	element.scrollHeight > element.clientHeight &&
	["auto", "scroll"].includes(getComputedStyle(element).overflowY);

const isStop = (element: HTMLElement): boolean =>
	isVisible(element) && (element.matches(`${controls}, ${otherStops}`) || scrolls(element));

/** The radios that share one stop with this element, or the element alone. */
function group(element: HTMLElement, stops: Array<HTMLElement>): Array<HTMLElement> {
	const { form, name, type } = element as HTMLInputElement;
	if (type !== "radio" || name === "") {
		return [element];
	}
	return stops.filter((stop) => {
		const other = stop as HTMLInputElement;
		return other.type === "radio" && other.name === name && other.form === form;
	});
}

/**
 * Keeps Tab and Shift+Tab inside an element. Call it with the element's `keydown`. A native modal
 * dialog makes the page inert, but Tab past its last control still leaves for the page's `<body>`.
 *
 * The browser moves focus itself. This steps in only where nothing is left in that direction.
 */
export function keepTabInside(event: KeyboardEvent): void {
	const active = document.activeElement as HTMLElement | null;
	if (event.key !== "Tab" || event.defaultPrevented || active === null) {
		return;
	}
	const stops = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("*")].filter(
		isStop,
	);
	const current = group(active, stops);
	const ahead = event.shiftKey
		? Node.DOCUMENT_POSITION_PRECEDING
		: Node.DOCUMENT_POSITION_FOLLOWING;
	const goesOn = stops.some(
		(stop) => !current.includes(stop) && (active.compareDocumentPosition(stop) & ahead) !== 0,
	);
	const end = stops.at(event.shiftKey ? -1 : 0);
	if (!goesOn && end !== undefined) {
		event.preventDefault();
		// A radio group is entered at the radio that's chosen.
		const chosen = group(end, stops).find((radio) => radio.matches("input:checked"));
		(chosen ?? end).focus();
	}
}
