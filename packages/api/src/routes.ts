import { IncompatibleSchemaVersionError, validate } from "@mergemap/contracts";
import type { ApiError, ReviewEventRequest } from "@mergemap/contracts";
import {
	anchorAt,
	blobsOf,
	earlierWork,
	filePatch,
	lastSequenceOf,
	linesIn,
	notesOf,
} from "@mergemap/review";
import type { FileLine } from "@mergemap/review";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";

import type {
	EarlierAnswer,
	EventAnswer,
	EventsAnswer,
	LinesAnswer,
	ReviewAnswer,
} from "./answers";
import { applyEvent } from "./events";
import type { Outcome } from "./events";
import { UnreadableComparisonError } from "./host";
import type {
	AskedComparison,
	ComparisonHistory,
	ProviderCheck,
	ReviewHost,
	ReviewTransaction,
} from "./host";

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

/** A body as an event request, or nothing when it isn't one. */
function requestIn(text: string, contentType = ""): ReviewEventRequest | undefined {
	const [mediaType] = contentType.split(";");
	if (mediaType?.trim().toLowerCase() !== "application/json") {
		return undefined;
	}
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

/** What a query without a review is told, for a snapshot is read only through one. */
const noReview = "The review the snapshot is read through has to be in “review”.";

const isSide = (side: string | undefined): side is FileLine["side"] =>
	side === "old" || side === "new";
const isLineNumber = (line: string | undefined): line is string =>
	line !== undefined && /^[1-9]\d*$/.test(line);

/** The line a query asks for, nothing when it asks for none, or `invalid`. */
function lineOf(
	side: string | undefined,
	line: string | undefined,
): FileLine | "invalid" | undefined {
	if (side === undefined && line === undefined) {
		return undefined;
	}
	return isSide(side) && isLineNumber(line) ? { side, number: Number(line) } : "invalid";
}

/** The fields of a host's check, named one by one as the review's are. */
function checkOf(check: ProviderCheck): ProviderCheck {
	if (check.kind === "unchecked") {
		return { kind: check.kind, reason: check.reason };
	}
	const { files, added, removed } = check;
	return check.kind === "complete"
		? { kind: check.kind, files, added, removed }
		: { kind: check.kind, files, added, removed, missing: check.missing };
}

/** The fields of a host's history, named one by one too. */
function historyOf(history: ComparisonHistory): ComparisonHistory {
	const { comparisons, reviewedId, opened, inLatest } = history;
	return {
		// Both branches are the same, since the type only takes each kind by itself.
		comparisons: comparisons.map(({ kind, comparisonId, base, head }) =>
			kind === "readable" ? { kind, comparisonId, base, head } : { kind, comparisonId, base, head },
		),
		reviewedId,
		opened: { comparisonId: opened.comparisonId, since: opened.since },
		inLatest,
	};
}

/** The comparison a query asks for, or nothing when it asks for the latest one. */
function askedIn(c: Context): AskedComparison | undefined {
	const { comparison: comparisonId, since } = c.req.query();
	return comparisonId === undefined && since === undefined ? undefined : { comparisonId, since };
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
		if (error instanceof UnreadableComparisonError) {
			const message = "This comparison can't be read any more.";
			return answerError(c, 404, { code: "unavailable", message, reason: "missing" });
		}
		if ("getResponse" in error) {
			// Made on the context, so it keeps the headers a program in front of the routes has set.
			const response = error.getResponse();
			return c.newResponse(response.body, response);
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
		const held = await host.review(viewer, id, askedIn(c));
		if (held === undefined) {
			return notFound(c);
		}
		const { manifest, events, history } = held;
		// Nobody works on the changes since a comparison, also when a real one has the same two ends.
		const isSince = history?.opened.since !== undefined;
		const onComparison = events.filter(
			({ comparisonId }) => !isSince && comparisonId === manifest.comparison.id,
		);
		const own = notesOf(onComparison.filter(({ actorId }) => actorId === viewer.id));
		// Named one by one, so nothing else a host keeps on the review is ever sent.
		const answer: ReviewAnswer = {
			id,
			viewerId: viewer.id,
			manifest,
			history: history && historyOf(history),
			binding: held.binding && {
				workspaceId: held.binding.workspaceId,
				projectId: held.binding.projectId,
				policy: held.binding.policy,
			},
			providerCheck: held.providerCheck && !isSince ? checkOf(held.providerCheck) : undefined,
			newerHead: held.newerHead,
			title: held.title,
			pullRequest: held.pullRequest,
			checks: held.checks,
			commits: held.commits,
			evidence: held.evidence,
			behaviorChanges: held.behaviorChanges,
			patterns: held.patterns,
			paths: held.paths,
			marks: isSince ? [] : held.marks,
			comments: notesOf(onComparison).comments,
			decision: own.decision,
			resolvedFindings: own.resolvedFindings,
			cursor: lastSequenceOf(events),
		};
		return c.json(answer);
	});

	app.get("/reviews/:reviewId/earlier", async (c) => {
		const reviewId = c.req.param("reviewId");
		const viewer = c.get("viewer");
		const held = await host.earlier?.(viewer, reviewId);
		if (held === undefined) {
			return notFound(c);
		}
		const work = await earlierWork({ reviewId, reviewerId: viewer.id }, held);
		const answer: EarlierAnswer = {
			comparisonId: work.comparisonId,
			reopened: work.reopened,
			hasWithheld: work.hasWithheld,
			unread: work.unread,
			comments: work.comments,
			findings: work.findings,
			resolved: work.resolved,
			rechecked: work.rechecked,
			decision: work.decision,
		};
		return c.json(answer);
	});

	app.get("/reviews/:reviewId/events", async (c) => {
		const after = c.req.query("after");
		if (after === undefined || !/^\d+$/.test(after)) {
			return invalid(c, "The cursor in “after” has to be a whole number.");
		}
		// Past this a number isn't exact, and a host's storage may refuse it.
		const sequence = Math.min(Number(after), Number.MAX_SAFE_INTEGER);
		const answer = await host.events(c.get("viewer"), c.req.param("reviewId"), sequence);
		if (answer === undefined) {
			return notFound(c);
		}
		const { events, cursor } = answer;
		if (sequence > cursor) {
			const message = "That cursor is after the review's last event. Read the review again.";
			return answerError(c, 410, { code: "cursor_expired", message });
		}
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
			const request = requestIn(await c.req.text(), c.req.header("content-type"));
			const viewer = c.get("viewer");
			const reviewId = c.req.param("reviewId");
			const session = { reviewId, actorId: viewer.id, at: new Date().toISOString() };
			// The host decides on access first, so a bad body never tells that a review is there.
			const work = async (held: ReviewTransaction): Promise<Outcome> => {
				if (request === undefined) {
					const message = "The body has to be a review event request, as application/json.";
					return { ok: false, code: "invalid_request", message };
				}
				return applyEvent(request, session, held);
			};
			const outcome = await host.transaction(viewer, reviewId, work, request);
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
		const reviewId = c.req.query("review");
		if (!reviewId) {
			return invalid(c, noReview);
		}
		const held = await host.snapshot(
			c.get("viewer"),
			reviewId,
			c.req.param("snapshotId"),
			askedIn(c),
		);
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
		const reviewId = c.req.query("review");
		if (!reviewId) {
			return invalid(c, noReview);
		}
		const line = lineOf(c.req.query("side"), c.req.query("line"));
		if (line === "invalid") {
			return invalid(c, "A line needs “side”, as old or new, and “line”, from 1.");
		}
		const held = await host.snapshot(
			c.get("viewer"),
			reviewId,
			c.req.param("snapshotId"),
			askedIn(c),
		);
		if (held === undefined) {
			return notFound(c);
		}
		const result = await anchorAt(held.manifest, held, c.req.param("fileId"), line);
		return result.ok ? c.json(result.anchor) : notFound(c);
	});

	app.get("/snapshots/:snapshotId/files/:fileId/lines", async (c) => {
		const reviewId = c.req.query("review");
		if (!reviewId) {
			return invalid(c, noReview);
		}
		const { side, start, end } = c.req.query();
		if (
			!isSide(side) ||
			!isLineNumber(start) ||
			!isLineNumber(end) ||
			Number(end) < Number(start)
		) {
			return invalid(c, "Lines need “side”, as old or new, and “start” and “end”, from 1.");
		}
		const held = await host.snapshot(
			c.get("viewer"),
			reviewId,
			c.req.param("snapshotId"),
			askedIn(c),
		);
		const blob = held && blobsOf(held.manifest, c.req.param("fileId"))?.[side];
		if (!held || !blob) {
			return notFound(c);
		}
		const text = await held.text(blob);
		if (text === undefined) {
			const message = "This file's text isn't here.";
			return answerError(c, 404, { code: "unavailable", message, reason: "missing" });
		}
		const lines = linesIn(text, { startLine: Number(start), endLine: Number(end) });
		return lines === undefined ? notFound(c) : c.json(lines satisfies LinesAnswer);
	});

	return app;
}
