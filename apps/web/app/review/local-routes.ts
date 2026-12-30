import { requestsTo } from "@mergemap/api/client";
import type { Fetch } from "@mergemap/api/client";

import type { Milestone, Notes } from "./provider";

/** What a run of the `mergemap` command opened. */
export interface Launch {
	reviewId: string;
	/** What the reviewer has to know about the run, each a sentence. */
	notices: Array<string>;
}

/** An unsent comment at its place. */
export type Draft = Notes["drafts"][number];

const json = (method: "POST" | "PUT", body: Draft | { name: Milestone }): RequestInit => ({
	method,
	headers: { "content-type": "application/json" },
	body: JSON.stringify(body),
});

/**
 * The routes only the `mergemap` command has, for what never leaves the machine. Their errors are
 * the review API's, so each throws a `ReviewApiError`, and an error of `fetch` passes through.
 */
export function localRoutes(fetch: Fetch, base = "/api/local") {
	const request = requestsTo(fetch, base);
	return {
		launch: async (): Promise<Launch> => (await request(["launch"])).json(),
		/** The drafts on the review's open comparison, as a list. */
		drafts: async (reviewId: string): Promise<Array<Draft>> =>
			(await request(["reviews", reviewId, "drafts"])).json(),
		/** Saves the draft of its place. One with an empty body is removed. */
		async keepDraft(reviewId: string, draft: Draft): Promise<void> {
			await request(["reviews", reviewId, "drafts"], "", json("PUT", draft));
		},
		/** Says what the page has shown. The command counts the first of each. */
		async reached(name: Milestone): Promise<void> {
			await request(["milestones"], "", json("POST", { name }));
		},
	};
}
