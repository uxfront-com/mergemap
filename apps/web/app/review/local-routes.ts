import { requestsTo } from "@mergemap/api/client";
import type { Fetch } from "@mergemap/api/client";
import type { Item, Reason } from "@mergemap/sync";

import type { Milestone, Notes } from "./provider";

/** What a run of the `mergemap` command opened. */
export interface Launch {
	reviewId: string;
	/** The snapshot that the notices and the problems are about. */
	snapshotId: string;
	/** What the reviewer has to know about the run, each a sentence. */
	notices: Array<string>;
	/** Each citation of a behavior description that has no link, in a sentence with its reason. */
	citationProblems: Array<string>;
}

/** Why an item isn't synced. The last one is an action that only a later run of the command sends. */
export type LocalReason = Reason | "for-latest-run";

/** Where the review that this run opened stands, with the service and on this machine. */
export interface LocalSync {
	/** Whether this checkout shares its reviews. When it doesn't, the page shows no state. */
	isSharing: boolean;
	signInNeeded: boolean;
	/** The snapshot, and every action still in the pending log. Any other action is synced. */
	items: Array<Pick<Item, "kind" | "id" | "state"> & { reason?: LocalReason }>;
	/**
	 * The sequence of the last event that came back from the service and changed the work. Another one
	 * than before means that the work has to be read again.
	 */
	takenIn?: number;
	/**
	 * The snapshot that the run serves as the latest, and whether the review is at it. It isn't when
	 * another run moved the review on to one that this run can't read.
	 */
	latest: { snapshotId: string; isCurrent: boolean };
}

/** An unsent comment at its place. */
export type Draft = Notes["drafts"][number];
/** One that the command kept, with its file's path while the comparison it's on can be read. */
export type KeptDraft = Draft & { path?: string };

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
		/** The drafts on every comparison the review had, as a list. */
		drafts: async (reviewId: string): Promise<Array<KeptDraft>> =>
			(await request(["reviews", reviewId, "drafts"])).json(),
		/** Saves the draft of its place. One with an empty body is removed. */
		async keepDraft(reviewId: string, draft: Draft): Promise<void> {
			await request(["reviews", reviewId, "drafts"], "", json("PUT", draft));
		},
		/** @throws ReviewApiError `not_found` from a command that doesn't sync. */
		sync: async (): Promise<LocalSync> => (await request(["sync"])).json(),
		/** Has the command send and read now, and says where things stand once it has. */
		syncNow: async (): Promise<LocalSync> =>
			(await request(["sync"], "", { method: "POST" })).json(),
		/** Says what the page has shown. The command counts the first of each. */
		async reached(name: Milestone): Promise<void> {
			await request(["milestones"], "", json("POST", { name }));
		},
	};
}
