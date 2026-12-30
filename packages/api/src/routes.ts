import { IncompatibleSchemaVersionError, validate } from "@mergemap/contracts";
import type { ApiError, ReviewEventRequest } from "@mergemap/contracts";
import { anchorAt, filePatch, notesOf } from "@mergemap/review";
import type { FileLine } from "@mergemap/review";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { EventAnswer, EventsAnswer, ReviewAnswer } from "./answers";
import { applyEvent } from "./events";
import type { ReviewHost } from "./host";

/** The largest body of a request. A comment is the longest thing a reviewer sends. */
const MAX_BODY_BYTES = 256 * 1024;

const answerError = (
	c: Context,
	status: 400 | 401 | 404 | 409 | 410 | 413 | 500,
	error: ApiError,
): Response => c.json(error, status);

const invalid = (c: Context, message: string): Response =>
	answerError(c, 400, { code: "invalid_request", message });

/** One same body for whatever is unknown or forbidden, so it never says which. */
const notFound = (c: Context): Response =>
	answerError(c, 404, { code: "not_found", message: "Nothing was found here." });

/** The body as an event request, or nothing when it isn't one. */
async function readRequest(c: Context): Promise<ReviewEventRequest | undefined> {
	const [mediaType] = (c.req.header("content-type") ?? "").split(";");
	if (mediaType?.trim().toLowerCase() !== "application/json") {
		return undefined;
	}
	const text = await c.req.text();
	let document: unknown;
	try {
		document = JSON.parse(text);
	} catch {
		// Text that isn't JSON gets the same answer as a document that isn't the record.
		return undefined;
	}
	const result = validate("review-event-request", document);
	return result.ok ? result.value : undefined;
}

/** The line a query asks for, nothing when it asks for none, or `invalid`. */
function lineOf(
	side: string | undefined,
	line: string | undefined,
): FileLine | "invalid" | undefined {
	if (side === undefined && line === undefined) {
		return undefined;
	}
	const isLine = line !== undefined && /^[1-9]\d*$/.test(line);
	return (side === "old" || side === "new") && isLine ? { side, number: Number(line) } : "invalid";
}

/**
 * The review API, to mount at `/api/v1`. It asks the host who is calling and where reviews are
 * kept, and knows neither. Every error it answers is the contract's `api-error` record.
 *
 * It asks for a viewer first on every path under where it's mounted, one it doesn't know included.
 * Hono drops the `notFound` of an app that is mounted, so the host answers unknown paths under
 * `/api` itself. It also checks where a request comes from, like its `Host` and `Origin`.
 *
 * @example
 * const app = new Hono().route("/api/v1", reviewRoutes(host));
 * app.notFound((c) => c.json({ code: "not_found", message: "Nothing was found here." }, 404));
 */
export function reviewRoutes<V extends { id: string }>(host: ReviewHost<V>) {
	const app = new Hono<{ Variables: { viewer: V } }>();

	app.onError((error, c) => {
		if (error instanceof IncompatibleSchemaVersionError) {
			const { message, found, supported } = error;
			return answerError(c, 409, {
				code: "incompatible_schema_version",
				message,
				found,
				supported,
			});
		}
		host.report(error);
		const message = "Something went wrong. Try again.";
		return answerError(c, 500, { code: "internal_error", message });
	});

	app.use(async (c, next) => {
		const viewer = await host.viewer(c);
		if (viewer === undefined) {
			return answerError(c, 401, { code: "unauthenticated", message: "Sign in to continue." });
		}
		c.set("viewer", viewer);
		return next();
	});

	app.get("/reviews/:reviewId", async (c) => {
		const id = c.req.param("reviewId");
		const viewer = c.get("viewer");
		const held = await host.review(viewer, id);
		if (held === undefined) {
			return notFound(c);
		}
		const { manifest, events } = held;
		const onComparison = events.filter(
			({ comparisonId }) => comparisonId === manifest.comparison.id,
		);
		// Named one by one, so nothing else a host keeps on the review is ever sent.
		const answer: ReviewAnswer = {
			id,
			viewerId: viewer.id,
			manifest,
			title: held.title,
			pullRequest: held.pullRequest,
			checks: held.checks,
			commits: held.commits,
			evidence: held.evidence,
			behaviorChanges: held.behaviorChanges,
			patterns: held.patterns,
			paths: held.paths,
			marks: held.marks,
			comments: notesOf(onComparison).comments,
			decision: notesOf(onComparison.filter(({ actorId }) => actorId === viewer.id)).decision,
			cursor: events.at(-1)?.sequence ?? 0,
		};
		return c.json(answer);
	});

	app.get("/reviews/:reviewId/events", async (c) => {
		const after = c.req.query("after");
		if (after === undefined || !/^\d+$/.test(after)) {
			return invalid(c, "The cursor in “after” has to be a whole number.");
		}
		const held = await host.review(c.get("viewer"), c.req.param("reviewId"));
		if (held === undefined) {
			return notFound(c);
		}
		const cursor = held.events.at(-1)?.sequence ?? 0;
		if (Number(after) > cursor) {
			const message = "That cursor is after the review's last event. Read the review again.";
			return answerError(c, 410, { code: "cursor_expired", message });
		}
		const events = held.events.filter(({ sequence }) => sequence > Number(after));
		return c.json({ events, cursor } satisfies EventsAnswer);
	});

	app.post(
		"/reviews/:reviewId/events",
		bodyLimit({
			maxSize: MAX_BODY_BYTES,
			onError: (c) =>
				answerError(c, 413, { code: "invalid_request", message: "The request is too large." }),
		}),
		async (c) => {
			const request = await readRequest(c);
			if (request === undefined) {
				return invalid(c, "The body has to be a review event request, as application/json.");
			}
			const viewer = c.get("viewer");
			const reviewId = c.req.param("reviewId");
			const session = { reviewId, actorId: viewer.id, at: new Date().toISOString() };
			const outcome = await host.transaction(viewer, reviewId, (held) =>
				applyEvent(request, session, held),
			);
			if (outcome === undefined) {
				return notFound(c);
			}
			if (!outcome.ok) {
				const { code, message } = outcome;
				return answerError(c, code === "conflict" ? 409 : 400, { code, message });
			}
			const { event, marks, repeated } = outcome;
			return c.json({ event, marks } satisfies EventAnswer, repeated ? 200 : 201);
		},
	);

	app.get("/snapshots/:snapshotId/files/:fileId/patch", async (c) => {
		const held = await host.snapshot(c.get("viewer"), c.req.param("snapshotId"));
		const fileId = c.req.param("fileId");
		const file = held?.manifest.files.find((changed) => changed.fileId === fileId);
		if (held === undefined || file === undefined) {
			return notFound(c);
		}
		const patch =
			file.patch === "complete"
				? await held.patch(fileId)
				: await filePatch(file, held.manifest.comparison.id, held);
		if (patch === undefined) {
			const message = "This file's patch is no longer here.";
			return answerError(c, 404, { code: "unavailable", message, reason: "missing" });
		}
		return c.json(patch);
	});

	app.get("/snapshots/:snapshotId/files/:fileId/anchor", async (c) => {
		const line = lineOf(c.req.query("side"), c.req.query("line"));
		if (line === "invalid") {
			return invalid(c, "A line needs “side”, as old or new, and “line”, from 1.");
		}
		const held = await host.snapshot(c.get("viewer"), c.req.param("snapshotId"));
		if (held === undefined) {
			return notFound(c);
		}
		const result = await anchorAt(held.manifest, held, c.req.param("fileId"), line);
		return result.ok ? c.json(result.anchor) : notFound(c);
	});

	return app;
}
