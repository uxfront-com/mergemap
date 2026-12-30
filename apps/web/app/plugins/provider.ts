import { defineNuxtPlugin } from "nuxt/app";

import { browserLock } from "../review/browser-store";
import { fixtureReviews } from "../review/fixture-provider";
import { reviewProviderKey } from "../stores/review";

/** The one place that says where this app's reviews come from. */
export default defineNuxtPlugin(({ vueApp }) => {
	vueApp.provide(
		reviewProviderKey,
		// A browser that blocks storage throws as soon as the page names it.
		fixtureReviews(() => localStorage, browserLock(navigator.locks)),
	);
});
