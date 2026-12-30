import { onBeforeUnmount, onMounted } from "vue";
import type { ShallowRef } from "vue";

/** Keeps an element's height in a CSS variable of its parent, for what the element may cover. */
export function useMeasuredHeight(
	element: Readonly<ShallowRef<HTMLElement | null>>,
	variable: `--${string}`,
): void {
	let observer: ResizeObserver | undefined;
	onMounted(() => {
		const measured = element.value;
		if (measured === null) {
			return;
		}
		observer = new ResizeObserver(() => {
			measured.parentElement?.style.setProperty(
				variable,
				`${measured.getBoundingClientRect().height}px`,
			);
		});
		observer.observe(measured, { box: "border-box" });
	});
	onBeforeUnmount(() => observer?.disconnect());
}
