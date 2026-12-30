import type { Pinch, ScreenPoint } from "@mergemap/terrain";

/** What a gesture does to the map. Every distance is in CSS pixels. */
export interface MapMoves {
	orbit(by: ScreenPoint): void;
	pan(by: ScreenPoint): void;
	/** Zooms by a ratio, around a point of the map. */
	zoom(ratio: number, at: ScreenPoint): void;
	pinch(from: Pinch, to: Pinch): void;
}

/** How far a pointer moves before a press is a drag. */
const DRAG_DISTANCE = 4;
/** How much a pixel of a wheel zooms. A trackpad's pinch sends far smaller steps. */
const WHEEL_ZOOM = 0.0015;
const TRACKPAD_PINCH_ZOOM = 0.01;
/** The pixels in a line, for a wheel that counts lines. */
const WHEEL_LINE = 16;
/** How far one press of an arrow moves the view. */
const ARROW_STEP = 40;

const arrows = new Map<string, ScreenPoint>([
	["ArrowLeft", { x: ARROW_STEP, y: 0 }],
	["ArrowRight", { x: -ARROW_STEP, y: 0 }],
	["ArrowUp", { x: 0, y: ARROW_STEP }],
	["ArrowDown", { x: 0, y: -ARROW_STEP }],
]);

/** Safari's event for a trackpad's pinch, which no type library has. */
type GestureEvent = MouseEvent & { scale: number };

const between = (from: ScreenPoint, to: ScreenPoint): ScreenPoint => ({
	x: to.x - from.x,
	y: to.y - from.y,
});

const pinchOf = (first: ScreenPoint, second: ScreenPoint): Pinch => ({
	midpoint: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
	distance: Math.hypot(second.x - first.x, second.y - first.y),
});

/** Where an event is in the element that listens for it. */
const placeOf = (event: MouseEvent): ScreenPoint => {
	const { left, top } = (event.currentTarget as HTMLElement).getBoundingClientRect();
	return { x: event.clientX - left, y: event.clientY - top };
};

/** An arrow key moves the view its way. One with a modifier stays the browser's. */
export function panByArrow(event: KeyboardEvent, moves: Pick<MapMoves, "pan">): void {
	const by = arrows.get(event.key);
	if (by !== undefined && !event.altKey && !event.ctrlKey && !event.metaKey) {
		event.preventDefault();
		moves.pan(by);
	}
}

/** The listeners of the element the map is drawn in, by event name. */
export function mapGestures(moves: MapMoves) {
	const pointers = new Map<number, ScreenPoint>();
	let pressedAt: ScreenPoint | undefined;
	let dragged = false;
	let gestureScale = 1;

	const release = ({ pointerId }: PointerEvent): void => {
		pointers.delete(pointerId);
	};

	return {
		pointerdown(event: PointerEvent): void {
			if (event.button !== 0) {
				return;
			}
			if (pointers.size === 0) {
				pressedAt = placeOf(event);
				dragged = false;
			}
			pointers.set(event.pointerId, placeOf(event));
		},
		pointermove(event: PointerEvent): void {
			const from = pointers.get(event.pointerId);
			if (from === undefined || pressedAt === undefined) {
				return;
			}
			const to = placeOf(event);
			if (!dragged) {
				const { x, y } = between(pressedAt, to);
				if (Math.hypot(x, y) < DRAG_DISTANCE && pointers.size === 1) {
					return;
				}
				dragged = true;
			}
			// Capture waits for a drag, since it would take the click away from a point's button.
			const element = event.currentTarget as HTMLElement;
			if (!element.hasPointerCapture(event.pointerId)) {
				element.setPointerCapture(event.pointerId);
			}
			pointers.set(event.pointerId, to);
			const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
			if (other !== undefined) {
				moves.pinch(pinchOf(from, other), pinchOf(to, other));
			} else if (event.shiftKey) {
				moves.pan(between(from, to));
			} else {
				moves.orbit(between(from, to));
			}
		},
		pointerup: release,
		pointercancel: release,
		/** Leaving before a drag has begun ends the press, since nothing would say it was released. */
		pointerleave: release,
		wheel(event: WheelEvent): void {
			event.preventDefault();
			const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE : 1;
			const speed = event.ctrlKey ? TRACKPAD_PINCH_ZOOM : WHEEL_ZOOM;
			moves.zoom(Math.exp(-event.deltaY * delta * speed), placeOf(event));
		},
		gesturestart(event: Event): void {
			event.preventDefault();
			gestureScale = 1;
		},
		gesturechange(event: Event): void {
			event.preventDefault();
			// Fingers on a screen send these as well, and are already followed as pointers.
			if (pointers.size === 0) {
				const { scale } = event as GestureEvent;
				moves.zoom(scale / gestureScale, placeOf(event as GestureEvent));
				gestureScale = scale;
			}
		},
		/** The click that ends a drag chooses nothing. One from the keyboard has no `detail`. */
		clickCapture(event: MouseEvent): void {
			if (dragged && event.detail > 0) {
				event.stopPropagation();
			}
		},
	};
}
