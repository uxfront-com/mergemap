import { defineStore } from "pinia";
import { readonly, ref } from "vue";

const KEY = "mergemap:show-test-files";
const ON = "on";

/** Whether the browser has the choice saved as on. One that blocks its storage has none. */
function readChoice(): boolean {
	try {
		return localStorage.getItem(KEY) === ON;
	} catch {
		return false;
	}
}

/** What a reviewer set for every impact map. It's a setting and no work, so losing it costs a click. */
export const useMapStore = defineStore("map", () => {
	const showsTests = ref(readChoice());

	function showTests(shows: boolean): void {
		showsTests.value = shows;
		try {
			localStorage.setItem(KEY, shows ? ON : "off");
		} catch {
			// The choice then lasts as long as the page.
		}
	}

	return { showsTests: readonly(showsTests), showTests };
});
