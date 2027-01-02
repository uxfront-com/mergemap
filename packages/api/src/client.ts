import { validate } from "@mergemap/contracts";
import type {
	Anchor,
	ApiError,
	FilePatch,
	LinesTarget,
	ReviewEventRequest,
} from "@mergemap/contracts";
import type { FileLine } from "@mergemap/review";

import type {
	EarlierAnswer,
	EventAnswer,
	EventsAnswer,
	LinesAnswer,
	ReviewAnswer,
} from "./answers";
import type { AskedComparison } from "./host";

/** The part of `fetch` the client calls. Hono's `app.request` fits it too. */
export type Fetch = (url: string, init?: RequestInit) => Response | Promise<Response>;

/** The longest wait a service can ask for, about 23 days. A timer takes no longer one. */
const LONGEST_WAIT_S = 2_000_000;

/** The seconds an answer asks to wait in `Retry-After`, or nothing when it asks for none. */
export function waitOf(response: Response): number | undefined {
	const wait = Number(response.headers.get("retry-after") ?? undefined);
	return Number.isInteger(wait) && wait > 0 && wait <= LONGEST_WAIT_S ? wait : undefined;
}

/** An error the API answered. Its `code` is the contract's, and `error` its whole record. */
export class ReviewApiError extends Error {
	override readonly name = "ReviewApiError";
	readonly code: ApiError["code"];

	constructor(
		readonly status: number,
		readonly error: ApiError,
		/** The seconds the answer asked to wait. */
		readonly retryAfter?: number,
	) {
		super(error.message);
		this.code = error.code;
	}
}

/**
 * One function for each route of the review API. Each throws a `ReviewApiError` for an error the
 * API answers. An error of `fetch` itself, like a server that is gone, passes through as it is.
 */
export interface ReviewClient {
	/**
	 * A review at its latest comparison, or at the one that's asked for. A service from before the
	 * two parameters answers the latest whatever is asked, so check the answer's `history.opened`.
	 */
	review(reviewId: string, asked?: AskedComparison): Promise<ReviewAnswer>;
	/**
	 * What the viewer did on the earlier comparisons, as it is on the latest one. A service that
	 * doesn't know it answers a 404.
	 */
	earlier(reviewId: string): Promise<EarlierAnswer>;
	/**
	 * A changed file's patch, in a snapshot that the review has or had. This and the two below take
	 * the comparison that the snapshot was opened as.
	 */
	patch(
		reviewId: string,
		snapshotId: string,
		fileId: string,
		signal?: AbortSignal,
		asked?: AskedComparison,
	): Promise<FilePatch>;
	/** The anchor of a line, or of the whole file with no line. */
	anchor(
		reviewId: string,
		snapshotId: string,
		fileId: string,
		line?: FileLine,
		asked?: AskedComparison,
	): Promise<Anchor>;
	/**
	 * The text of some lines of one side of a file, which can be one the review leaves as it is. A
	 * long range gives its first 200 lines, and one past the end of the file gives fewer.
	 */
	lines(
		reviewId: string,
		snapshotId: string,
		fileId: string,
		range: Pick<LinesTarget, "side" | "startLine" | "endLine">,
		asked?: AskedComparison,
	): Promise<LinesAnswer>;
	/** Sends what a reviewer did. A retry sends the same request, and it counts once. */
	send(reviewId: string, request: ReviewEventRequest): Promise<EventAnswer>;
	/** The events after a cursor, which starts at 0. */
	events(reviewId: string, after: number): Promise<EventsAnswer>;
}

/** What a failure says: the record it answered, or an unexpected failure when it isn't one. */
async function errorOf(response: Response): Promise<ReviewApiError> {
	const text = await response.text();
	let document: unknown;
	try {
		document = JSON.parse(text);
	} catch {
		// Something between the page and the API answered, and not in the contract's words.
		document = undefined;
	}
	const result = validate("api-error", document);
	return new ReviewApiError(
		response.status,
		result.ok
			? result.value
			: { code: "internal_error", message: "The server gave an answer Mergemap can't read." },
		waitOf(response),
	);
}

/**
 * Sends requests to paths under one address, each part of a path encoded. A server that answers
 * errors in the contract's words can use it for routes of its own.
 *
 * @throws ReviewApiError for any answer that isn't a success.
 */
export const requestsTo =
	(fetch: Fetch, base: string) =>
	async (path: Array<string>, query = "", init?: RequestInit): Promise<Response> => {
		const response = await fetch(`${base}/${path.map(encodeURIComponent).join("/")}${query}`, init);
		if (!response.ok) {
			throw await errorOf(response);
		}
		return response;
	};

/** The query of these values, without those that aren't there. */
const queryOf = (values: Record<string, string | number | undefined>): string => {
	const given = Object.entries(values).flatMap(([name, value]) =>
		value === undefined ? [] : [`${name}=${encodeURIComponent(value)}`],
	);
	return given.length === 0 ? "" : `?${given.join("&")}`;
};

/** The query of a comparison, which is empty for the latest one. */
const at = ({ comparisonId, since }: AskedComparison = {}) => ({ comparison: comparisonId, since });

/**
 * Calls the review API.
 *
 * @param base Where its routes are mounted.
 * @example
 * const { manifest } = await reviewClient((url, init) => fetch(url, init)).review("rev_1");
 */
export function reviewClient(fetch: Fetch, base = "/api/v1"): ReviewClient {
	const request = requestsTo(fetch, base);
	const call = async <T>(...asked: Parameters<typeof request>): Promise<T> =>
		(await request(...asked)).json();
	return {
		review: (reviewId, asked) => call(["reviews", reviewId], queryOf(at(asked))),
		earlier: (reviewId) => call(["reviews", reviewId, "earlier"]),
		patch: (review, snapshotId, fileId, signal, asked) =>
			call(["snapshots", snapshotId, "files", fileId, "patch"], queryOf({ review, ...at(asked) }), {
				signal,
			}),
		anchor: (review, snapshotId, fileId, line, asked) =>
			call(
				["snapshots", snapshotId, "files", fileId, "anchor"],
				queryOf({ review, side: line?.side, line: line?.number, ...at(asked) }),
			),
		lines: (review, snapshotId, fileId, { side, startLine, endLine }, asked) =>
			call(
				["snapshots", snapshotId, "files", fileId, "lines"],
				queryOf({ review, side, start: startLine, end: endLine, ...at(asked) }),
			),
		send: (reviewId, request) =>
			call(["reviews", reviewId, "events"], "", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(request),
			}),
		events: (reviewId, after) => call(["reviews", reviewId, "events"], `?after=${after}`),
	};
}
