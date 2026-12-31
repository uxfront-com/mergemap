import type { Fetch } from "@mergemap/api/client";

/** The longest wait for the answer to what is sent, as the command's sync has. */
const SEND_LIMIT_MS = 10_000;
/** The longest wait for an answer to read, since the service asks GitHub meanwhile. */
const READ_LIMIT_MS = 30_000;

/** Ends each request to the hosted service that gets no answer in time, with an error. */
export const withTimeLimit =
	(fetch: Fetch): Fetch =>
	(url, init) =>
		fetch(url, {
			...init,
			signal: AbortSignal.timeout(init?.method === "POST" ? SEND_LIMIT_MS : READ_LIMIT_MS),
		});
