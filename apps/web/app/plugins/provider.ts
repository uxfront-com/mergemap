import { defineNuxtPlugin } from "nuxt/app";

import { fixtureReviews } from "../review/fixture-provider";
import { reviewProviderKey } from "../stores/review";

/** The one place that says where this app's reviews come from. */
export default defineNuxtPlugin(({ vueApp }) => {
	vueApp.provide(reviewProviderKey, fixtureReviews);
});
