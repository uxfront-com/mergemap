import { defineNuxtPlugin } from "nuxt/app";

import type { ReviewProvider } from "../review/provider";
import { reviewProviderKey } from "../stores/review";

const isVisible = (): boolean => document.visibilityState === "visible";
const onVisible = (wake: () => void): void =>
	document.addEventListener("visibilitychange", () => {
		if (isVisible()) {
			wake();
		}
	});

/** Each place the reviews can come from, loaded only when it's the one. */
const providers = {
	async recorded() {
		const [{ fixtureReviews }, { browserLock }] = await Promise.all([
			import("../review/fixture-provider"),
			import("../review/browser-store"),
		]);
		// A browser that blocks storage throws as soon as the page names it.
		return fixtureReviews(() => localStorage, browserLock(navigator.locks));
	},
	async local() {
		const { liveReviews } = await import("../review/live-provider");
		return liveReviews((url, init) => fetch(url, init), {
			isVisible,
			onWake(wake) {
				window.addEventListener("focus", wake);
				onVisible(wake);
			},
		});
	},
	async hosted() {
		const [{ hostedReviews }, { browserLock }, { gitHubSignIn }, { withTimeLimit }] =
			await Promise.all([
				import("../review/hosted-provider"),
				import("../review/browser-store"),
				import("../review/sign-in"),
				import("../review/time-limit"),
			]);
		const channel = new BroadcastChannel("mergemap");
		return hostedReviews({
			fetch: (url, init) => fetch(url, init),
			database: () => indexedDB,
			lock: browserLock(navigator.locks),
			signIn: gitHubSignIn(
				withTimeLimit((url, init) => fetch(url, init)),
				() => sessionStorage,
				(url) => location.assign(url),
			),
			channel: {
				post: (message) => channel.postMessage(message),
				listen: (hear) => channel.addEventListener("message", ({ data }) => hear(data)),
			},
			onWake(wake) {
				window.addEventListener("online", wake);
				onVisible(wake);
			},
		});
	},
} satisfies Record<string, () => Promise<ReviewProvider>>;

const isProvider = (name: string): name is keyof typeof providers => Object.hasOwn(providers, name);

/**
 * The one place that says where this app's reviews come from. The page's `mergemap-provider` tag
 * names it, so whoever serves the built app chooses, and the app is built once.
 */
export default defineNuxtPlugin(async ({ vueApp }) => {
	const tag = document.querySelector<HTMLMetaElement>('meta[name="mergemap-provider"]');
	const name = tag?.content ?? "";
	if (!isProvider(name)) {
		throw new Error(`The page names no provider of reviews this app has: “${name}”.`);
	}
	vueApp.provide(reviewProviderKey, await providers[name]());
});
