import { anchorProblem } from "@mergemap/api";
import { validate } from "@mergemap/contracts";
import type { CommentDraft, LocalStore } from "@mergemap/sqlite";
import { Hono } from "hono";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";

import { notFound, refuse } from "./answers";
import { LOCAL } from "./local-host";
import type { LocalHost } from "./local-host";
import type { LocalSync } from "./sync-loop";
import type { Milestone } from "./times";

/** The review API's own limit for a comment. */
const MAX_BODY_BYTES = 256 * 1024;

/** What the routes tell of a run, and whom they tell what the page did. */
export interface LocalRun {
	reviewId: string;
	/** The snapshot the run opened, which the notices and the problems below are about. */
	snapshotId: string;
	/** What the review is at now, which another run can have moved on. */
	latest: LocalHost["latest"];
	reviews: Pick<LocalStore["reviews"], "comparisons">;
	/** What the reviewer has to know about the run, each a sentence. */
	notices: Array<string>;
	/** Why a citation of a description gives no link, a sentence for each. */
	citationProblems: Array<string>;
	drafts: LocalStore["drafts"];
	reached(milestone: Milestone): void;
	/** Whether the run shares its review, and where each item stands. */
	sync(): Promise<LocalSync>;
	/** Sends what waits and takes in what came back, when the run shares its review. */
	syncNow(): Promise<void>;
}

/** What a body may hold, none of it checked yet. */
interface Body {
	anchor?: unknown;
	body?: unknown;
	name?: unknown;
}

/** The body, or nothing when it isn't sent as JSON. One that isn't an object has none of the fields. */
async function readBody(c: Context): Promise<Body | undefined> {
	const [mediaType] = (c.req.header("content-type") ?? "").split(";");
	if (mediaType?.trim().toLowerCase() !== "application/json") {
		return undefined;
	}
	const text = await c.req.text();
	try {
		const body: Body | null = JSON.parse(text);
		return body ?? undefined;
	} catch {
		// Text that isn't JSON gets the same answer as any other wrong body.
		return undefined;
	}
}

function readDraft(body: Body | undefined): CommentDraft | undefined {
	const anchor = validate("anchor", body?.anchor);
	return anchor.ok && typeof body?.body === "string"
		? { anchor: anchor.value, body: body.body }
		: undefined;
}

const isMilestone = (name: unknown): name is Milestone => name === "map" || name === "patch";

const invalid = (c: Context, message: string): Response =>
	refuse(c, 400, { code: "invalid_request", message });

/** The routes only the command has, to mount at `/api/local`. What they hold never leaves here. */
export function localRoutes({
	reviewId,
	snapshotId,
	latest,
	reviews,
	notices,
	citationProblems,
	drafts,
	reached,
	sync,
	syncNow,
}: LocalRun): Hono {
	/** Where the drafts of a comparison are. */
	const scopeOn = (comparisonId: string) => ({ reviewId, reviewerId: LOCAL, comparisonId });
	/** What the page is told of the sharing, and of whether the review moved on. */
	async function standing() {
		const { comparison, isCurrent } = await latest();
		return {
			...(await sync()),
			latest: { snapshotId: comparison.manifest.snapshotId, isCurrent },
		};
	}
	const app = new Hono();
	app.use(
		bodyLimit({
			maxSize: MAX_BODY_BYTES,
			onError: (c) =>
				refuse(c, 413, { code: "invalid_request", message: "The request is too large." }),
		}),
	);
	app.get("/launch", (c) => c.json({ reviewId, snapshotId, notices, citationProblems }));
	app.get("/sync", async (c) => c.json(await standing()));
	app.post("/sync", async (c) => {
		await syncNow();
		return c.json(await standing());
	});
	app.get("/reviews/:reviewId/drafts", async (c) => {
		if (c.req.param("reviewId") !== reviewId) {
			return notFound(c);
		}
		const { manifest } = (await latest()).comparison;
		return c.json(await drafts.list(scopeOn(manifest.comparison.id)));
	});
	app.put("/reviews/:reviewId/drafts", async (c) => {
		if (c.req.param("reviewId") !== reviewId) {
			return notFound(c);
		}
		const draft = readDraft(await readBody(c));
		if (draft === undefined) {
			return invalid(c, "The body has to be a draft, as application/json.");
		}
		const { manifest } = (await latest()).comparison;
		const { comparisonId } = draft.anchor;
		const had = await reviews.comparisons(reviewId);
		const isHad = had.some(({ comparison }) => comparison?.id === comparisonId);
		if (isHad && comparisonId !== manifest.comparison.id) {
			return refuse(c, 409, {
				code: "conflict",
				message: "The review has moved on from that comparison.",
			});
		}
		const problem = anchorProblem(draft.anchor, manifest);
		if (problem !== undefined) {
			return invalid(c, problem);
		}
		await drafts.keep(scopeOn(manifest.comparison.id), draft);
		return c.body(null, 204);
	});
	app.post("/milestones", async (c) => {
		const name = (await readBody(c))?.name;
		if (!isMilestone(name)) {
			return invalid(c, "The body has to name “map” or “patch”, as application/json.");
		}
		reached(name);
		return c.body(null, 204);
	});
	return app;
}
