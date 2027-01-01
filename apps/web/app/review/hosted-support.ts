import { reviewRoutes } from "@mergemap/api";
import type { ReviewBinding, ReviewContent } from "@mergemap/api";
import type { Fetch } from "@mergemap/api/client";
import { madeUpReview } from "@mergemap/api/made-up-review";
import { headersOf, memoryHost } from "@mergemap/api/memory-host";
import type { MemoryReview, MemoryUser } from "@mergemap/api/memory-host";
import type { ApiError } from "@mergemap/contracts";

import type { Received } from "./live-support";

/** What goes wrong with a request. `lost` reaches the service, and its answer never comes back. */
export type Fault = "down" | "lost" | { status: number; error: ApiError; retryAfter?: number };

type UserId = MemoryUser["id"];

const refusal = ({ status, error, retryAfter }: Exclude<Fault, string>): Response =>
	Response.json(error, {
		status,
		headers: retryAfter === undefined ? {} : { "retry-after": String(retryAfter) },
	});

/** The service's answers to each kind of failure. */
export const faults = {
	noSession: {
		status: 401,
		error: { code: "unauthenticated", message: "Sign in to continue." },
	},
	unavailable: {
		status: 503,
		error: { code: "internal_error", message: "GitHub can't be reached right now." },
	},
	tooMany: {
		status: 429,
		error: { code: "internal_error", message: "Too many requests." },
		retryAfter: 30,
	},
	refused: {
		status: 400,
		error: { code: "invalid_request", message: "The file isn't in this review." },
	},
} satisfies { [name: string]: Fault };

const names = { user_1: "First Reviewer", user_2: "Second Reviewer" } satisfies {
	[Id in UserId]: string;
};

/**
 * A made-up hosted service, for tests: the review API over a host in memory, with a session, and
 * the sign-in's routes. What it holds outlives a page, as the service's database does.
 *
 * @param about What the review says beyond what a host in memory knows, like its commits.
 */
export async function madeUpService(given?: MemoryReview, about: Partial<ReviewContent> = {}) {
	const viewerIds: Array<UserId> = ["user_1", "user_2"];
	const binding: ReviewBinding = {
		workspaceId: "ws_1",
		projectId: "prj_1",
		policy: "full-analysis",
	};
	const review: MemoryReview = { ...(given ?? (await madeUpReview())), viewerIds, binding };
	const host = memoryHost([review]);
	const api = reviewRoutes({
		...host,
		async review(viewer, reviewId, asked) {
			const content = await host.review(viewer, reviewId, asked);
			return content && { ...content, ...about };
		},
	});
	const received: Array<Received> = [];
	/** Who the browser's cookie says is signed in. */
	let session: UserId | undefined = "user_1";
	/** What the service says of the marks of groups. An older one says nothing. */
	let marksGroups: unknown;
	let faultOf: ((request: Received) => Fault | undefined) | undefined;

	async function answer({ method, path }: Received, init?: RequestInit): Promise<Response> {
		if (method === "POST" && path === "/api/auth/sign-in/social") {
			return Response.json({ url: "https://github.com/login/oauth/authorize", redirect: true });
		}
		if (method === "POST" && path === "/api/auth/sign-out") {
			session = undefined;
			return Response.json({ success: true });
		}
		if (session === undefined) {
			return refusal(faults.noSession);
		}
		if (path === "/api/v1/me") {
			const user = { id: session, name: names[session], email: "reviewer@example.com" };
			return Response.json({ user, workspace: { id: binding.workspaceId }, marksGroups });
		}
		return api.request(path.slice("/api/v1".length), {
			...init,
			headers: { ...init?.headers, ...headersOf(session) },
		});
	}

	return {
		host,
		received,
		binding,
		signIn: (user: UserId | undefined) => (session = user),
		/** Sets what the service says of the marks of groups, from the next question on. */
		sayMarksGroups: (said: unknown) => (marksGroups = said),
		/** Makes the service's answer for this user that there's no such review. */
		revoke: (user: UserId) => void viewerIds.splice(viewerIds.indexOf(user), 1),
		/** Says which requests fail from now on, and how. With nothing, none does. */
		failing: (which: typeof faultOf) => (faultOf = which),
		/** Every event the service has. */
		events: async () => (await host.events({ id: "user_1" }, review.reviewId, 0))?.events ?? [],
		/** A page's way to the service. */
		fetch: (async (url, init) => {
			const { method = "GET", body } = init ?? {};
			const request: Received = {
				method,
				path: url,
				body: typeof body === "string" ? JSON.parse(body) : undefined,
			};
			received.push(request);
			const fault = faultOf?.(request);
			if (typeof fault === "object") {
				return refusal(fault);
			}
			const answered = fault === "down" ? undefined : await answer(request, init);
			if (answered === undefined || fault === "lost") {
				throw new TypeError("Failed to fetch");
			}
			return answered;
		}) satisfies Fetch,
	};
}
