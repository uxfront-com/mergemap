import type { Fetch } from "@mergemap/api/client";
import { files } from "@mergemap/api/made-up-review";
import { expect, test } from "vitest";

import { browserLock } from "./browser-store";
import { hostedReviews } from "./hosted-provider";
import { madeUpService } from "./hosted-support";
import { liveReviews } from "./live-provider";
import { madeUpCommand } from "./live-support";
import type { ReviewProvider } from "./provider";

/** Leaves each diff unanswered until its own signal ends it, as a browser's `fetch` does. */
const holding =
	(fetch: Fetch, signals: Array<AbortSignal | undefined>): Fetch =>
	(url, init) => {
		if (!url.includes("/patch")) {
			return fetch(url, init);
		}
		const signal = init?.signal ?? undefined;
		signals.push(signal);
		return new Promise((_, reject) => {
			signal?.addEventListener("abort", () => reject(signal.reason));
		});
	};
const readers: Array<
	[string, (signals: Array<AbortSignal | undefined>) => Promise<ReviewProvider>]
> = [
	[
		"local",
		async (signals) => liveReviews(holding((await madeUpCommand()).fetchAs("user_1"), signals)),
	],
	[
		"hosted",
		async (signals) =>
			hostedReviews({
				fetch: holding((await madeUpService()).fetch, signals),
				database: () => {
					throw new Error("This browser keeps nothing.");
				},
				lock: browserLock(undefined),
				signIn: { remember() {}, start: async () => {}, arrive: () => undefined },
				channel: { post() {}, listen() {} },
				onWake() {},
			}),
	],
];

test.each(readers)(
	"look-ahead: C5 the %s reader ends the request of a diff that is left",
	async (_, readerOn) => {
		const signals: Array<AbortSignal | undefined> = [];
		const provider = await readerOn(signals);
		const review = await provider.open("rev_1");
		const left = new AbortController();
		const outcome = provider.patch(review, files.changed, left.signal).catch(() => "ended");
		left.abort();
		expect(signals.map((signal) => signal?.aborted)).toEqual([true]);
		expect(await outcome).toBe("ended");
		expect(provider.problem.value ?? "").not.toContain("Mergemap has stopped");
		expect(provider.lost?.value).toBeUndefined();
	},
);
