import type { Fetch } from "@mergemap/api/client";

/** The longest wait for the answer to what is sent, as the command's sync has. */
const SEND_LIMIT_MS = 10_000;
/** The longest wait for an answer to read, since the service asks GitHub meanwhile. */
const READ_LIMIT_MS = 30_000;

/**
 * Ends each request to the hosted service that gets no answer in time, with an error. A request's
 * own signal still ends it sooner.
 */
export const withTimeLimit =
	(fetch: Fetch): Fetch =>
	(url, init) => {
		const limit = AbortSignal.timeout(init?.method === "POST" ? SEND_LIMIT_MS : READ_LIMIT_MS);
		const signal = init?.signal ? AbortSignal.any([init.signal, limit]) : limit;
		return fetch(url, { ...init, signal });
	};
