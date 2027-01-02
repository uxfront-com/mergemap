import { reviewRoutes } from "@mergemap/api";
import type { Fetch } from "@mergemap/api/client";
import { madeUpReview } from "@mergemap/api/made-up-review";
import { headersOf, memoryHost } from "@mergemap/api/memory-host";
import type { MemoryReview, MemoryUser } from "@mergemap/api/memory-host";
import type { ApiError } from "@mergemap/contracts";

import type { Draft, Launch, LocalSync } from "./local-routes";
import { withDraft } from "./notes";

/** A request as it reached the made-up command, with its body read as JSON. */
export interface Received {
	method: string;
	path: string;
	body: unknown;
}

const refusal = (status: number, error: ApiError) => Response.json(error, { status });

/**
 * A made-up `mergemap` command, for tests: the review API over a host in memory, and the command's
 * own routes. What it holds outlives a page, as the command's disk does.
 */
export async function madeUpCommand(given?: MemoryReview) {
	const review = given ?? (await madeUpReview());
	const host = memoryHost([review]);
	const api = reviewRoutes(host);
	const received: Array<Received> = [];
	const launch: Launch = {
		reviewId: review.reviewId,
		snapshotId: review.manifest.snapshotId,
		notices: ["This head isn't on any remote-tracking branch, so it isn't pushed."],
		citationProblems: [],
	};
	let drafts: Array<Draft> = [];
	/** What the sync says. Nothing for a command that has none, which answers a 404. */
	let syncing:
		| ((operationIds: Array<string>) => Omit<LocalSync, "latest"> & Partial<LocalSync>)
		| undefined;

	/** The snapshot the review is at. */
	async function latestOf(user: MemoryUser["id"]) {
		const { manifest, events } = (await host.review({ id: user }, review.reviewId)) ?? {};
		return { snapshotId: manifest?.snapshotId ?? "", events };
	}

	async function local(
		user: MemoryUser["id"],
		method: string,
		path: string,
		body: string,
	): Promise<Response> {
		switch (`${method} ${path}`) {
			case "GET /launch":
				return Response.json(launch);
			case "GET /sync":
			case "POST /sync":
				if (syncing !== undefined) {
					const { snapshotId, events = [] } = await latestOf(user);
					const standing: LocalSync = {
						latest: { snapshotId, isCurrent: true },
						...syncing(events.map(({ operationId }) => operationId)),
					};
					return Response.json(standing);
				}
				break;
			case "POST /milestones":
				return new Response(null, { status: 204 });
			case `GET /reviews/${review.reviewId}/drafts`:
				return Response.json(drafts);
			case `PUT /reviews/${review.reviewId}/drafts`: {
				const draft: Draft = JSON.parse(body);
				const { comparisonId } = draft.anchor;
				const had = (await host.review({ id: user }, review.reviewId))?.history?.comparisons;
				if (!had?.some((known) => known.comparisonId === comparisonId)) {
					return refusal(400, { code: "invalid_request", message: "The review never had it." });
				}
				const isOnSame = ({ anchor }: Draft) => anchor.comparisonId === comparisonId;
				const own = { comments: [], drafts: drafts.filter(isOnSame) };
				drafts = [
					...drafts.filter((kept) => !isOnSame(kept)),
					...withDraft(own, draft.anchor, draft.body).drafts,
				];
				return new Response(null, { status: 204 });
			}
		}
		return refusal(404, { code: "not_found", message: "Nothing was found here." });
	}

	return {
		host,
		received,
		/** What the run says of itself, which a test can change before a page asks. */
		launch,
		drafts: () => drafts,
		/** Sets where the work stands with the service, by the operations it holds, from the next question on. */
		setSync: (now: NonNullable<typeof syncing>) => (syncing = now),
		/** A page's way to the command, as one of the host's users or with no session. */
		fetchAs:
			(user: MemoryUser["id"] | undefined): Fetch =>
			async (url, init) => {
				const { method = "GET", body } = init ?? {};
				const text = typeof body === "string" ? body : "";
				received.push({ method, path: url, body: text === "" ? undefined : JSON.parse(text) });
				if (user === undefined) {
					return refusal(401, { code: "unauthenticated", message: "Sign in to continue." });
				}
				return url.startsWith("/api/v1/")
					? api.request(url.slice("/api/v1".length), {
							...init,
							headers: { ...init?.headers, ...headersOf(user) },
						})
					: local(user, method, url.slice("/api/local".length), text);
			},
	};
}
