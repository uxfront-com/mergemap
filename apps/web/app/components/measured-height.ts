import { watchPostEffect } from "vue";
import type { ShallowRef } from "vue";

/** Keeps an element's height in a CSS variable of its parent, for what the element may cover. */
export function useMeasuredHeight(
	element: Readonly<ShallowRef<HTMLElement | null>>,
	variable: `--${string}`,
): void {
	watchPostEffect((onCleanup) => {
		const measured = element.value;
		const parent = measured?.parentElement;
		if (!measured || !parent) {
			return;
		}
		const observer = new ResizeObserver(() => {
			parent.style.setProperty(variable, `${measured.getBoundingClientRect().height}px`);
		});
		observer.observe(measured, { box: "border-box" });
		onCleanup(() => {
			observer.disconnect();
			parent.style.removeProperty(variable);
		});
	});
}
