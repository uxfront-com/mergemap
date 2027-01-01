import { defineStore } from "pinia";
import { readonly, ref } from "vue";

const KEY = "mergemap:show-in-pages";
const ON = "on";

/** Whether the browser has the choice saved as on. One that blocks its storage has none. */
function readChoice(): boolean {
	try {
		return localStorage.getItem(KEY) === ON;
	} catch {
		return false;
	}
}

/** What a reviewer set for every long list. It's a setting and no work, so losing it costs a click. */
export const useListsStore = defineStore("lists", () => {
	const showsPages = ref(readChoice());

	function showPages(shows: boolean): void {
		showsPages.value = shows;
		try {
			localStorage.setItem(KEY, shows ? ON : "off");
		} catch {
			// The choice then lasts as long as the page.
		}
	}

	return { showsPages: readonly(showsPages), showPages };
});
