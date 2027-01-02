import type {
	CheckRun,
	Pattern,
	PullRequest,
	ReviewAction,
	ReviewEventRequest,
} from "@mergemap/contracts";
import { manifestDigest as digestOfGroup } from "@mergemap/review";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describe, expect, test, vi } from "vitest";

import type { ReviewAnswer } from "./answers";
import { reviewClient } from "./client";
import type {
	ComparisonHistory,
	HeldReview,
	KnownComparison,
	ProviderCheck,
	ReviewHost,
} from "./host";
import {
	earlierHostCases,
	groupHostCases,
	historyHostCases,
	hostCases,
	madeUpGroups,
	sharedHostCases,
} from "./host-cases";
import { blobs, files, madeUpReview, movedOn, pushedOn } from "./made-up-review";
import type { MadeUpReview } from "./made-up-review";
import { headersOf, memoryHost } from "./memory-host";
import type { MemoryReview, MemoryUser } from "./memory-host";
import { reviewRoutes } from "./routes";

const reviewer = { id: "user_1", headers: headersOf("user_1") };
const other = { id: "user_2", headers: headersOf("user_2") };

async function setup(
	review: MadeUpReview & Pick<MemoryReview, "binding" | "found" | "patterns">,
	viewerIds?: MemoryReview["viewerIds"],
) {
	const host = memoryHost([{ ...review, viewerIds }]);
	return {
		host,
		reviewId: review.reviewId,
		reviewer,
		other,
		move: async (manifest: MemoryReview["manifest"]) => host.move(review.reviewId, manifest),
		lose: async (snapshotId: string) => host.lose(review.reviewId, snapshotId),
	};
}

hostCases((review) => setup(review));
groupHostCases((review) => setup(review));
historyHostCases((review) => setup(review));
earlierHostCases((review) => setup(review));
sharedHostCases((review, { shared }) => setup(review, shared ? undefined : ["user_1"]));

describe("a review on a host that names its workspace", () => {
	const binding = { workspaceId: "ws_1", projectId: "project_1", policy: "selective-source" };
	hostCases((review) => setup({ ...review, binding }));
});

/** A host that says more of each review than one in memory knows. */
const saying = (host: ReviewHost<MemoryUser>, about: Partial<HeldReview>) => ({
	...host,
	async review(viewer: MemoryUser, reviewId: string) {
		const held = await host.review(viewer, reviewId);
		return held && { ...held, ...about };
	},
});

describe("a review on a host that compares its files with the provider's list", () => {
	const providerCheck = { kind: "unchecked", reason: "unavailable" } as const;
	hostCases(async (review) => {
		const opened = await setup(review);
		return { ...opened, host: saying(opened.host, { providerCheck }) };
	});
});

describe("a review on a host that keeps no history", () => {
	hostCases(async (review) => {
		const opened = await setup(review);
		const host: ReviewHost<MemoryUser> = {
			...opened.host,
			async review(viewer, reviewId) {
				const held = await opened.host.review(viewer, reviewId);
				return held && { ...held, history: undefined };
			},
			snapshot: (viewer, reviewId, snapshotId) =>
				opened.host.snapshot(viewer, reviewId, snapshotId),
		};
		return { ...opened, host };
	});
});

describe("C18 a review under the host's own ID, behind what a program puts in front", () => {
	hostCases<MemoryUser>(async (review) => {
		const opened = await setup({ ...review, reviewId: "team/rev 7" });
		/** Who called, as only the program in front of the routes knows. */
		const callers = new WeakMap<Request, MemoryUser>();
		const { host } = opened;
		return {
			...opened,
			host: { ...host, viewer: async (context) => callers.get(context.req.raw) },
			serve: (served) =>
				new Hono()
					.use(async (c, next) => {
						const user = await host.viewer(c);
						if (user !== undefined) {
							callers.set(c.req.raw, user);
						}
						await next();
					})
					.route("/api/v1", reviewRoutes(served)),
		};
	});
});

describe("a review on a host that reads its groups only to mark one", () => {
	groupHostCases(async (review) => {
		const opened = await setup(review);
		const { host } = opened;
		const reading: ReviewHost<MemoryUser> = {
			...host,
			transaction: async (viewer, reviewId, work, request) => {
				if (request === undefined) {
					// No case expects this status, so a wrapper that drops the request fails its case.
					throw new HTTPException(501);
				}
				return host.transaction(viewer, reviewId, ({ patterns, ...held }) =>
					work(request.action.kind === "mark-group" ? { ...held, patterns } : held),
				);
			},
		};
		return { ...opened, host: reading };
	});
});

test("each group of the cases has its own digest", async () => {
	const review = await madeUpReview();
	const groups = Object.values(await madeUpGroups(review));

	expect(groups).toHaveLength(2);
	for (const group of groups) {
		const candidates = review.manifest.files.filter(({ fileId }) =>
			group.candidates.includes(fileId),
		);
		expect(candidates).toHaveLength(group.candidates.length);
		expect(group.manifestDigest).toBe(await digestOfGroup(group, candidates));
	}
});

test("a host is given the request that its transaction is for, and nothing for a bad body", async () => {
	const { host } = await setup(await madeUpReview(), ["user_1"]);
	const transaction = vi.spyOn(host, "transaction");
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const request: ReviewEventRequest = {
		operationId: "op_1",
		snapshotId: "snap_1",
		action: {
			kind: "mark-file",
			fileId: files.changed,
			contextDigest: `sha256:${"5".repeat(64)}`,
		},
	};
	const valid = JSON.stringify(request);
	for (const [user, body, type, status, given] of [
		[reviewer, valid, "application/json", 201, request],
		[reviewer, "{", "application/json", 400, undefined],
		[reviewer, "{}", "application/json", 400, undefined],
		[reviewer, valid, "text/plain", 400, undefined],
		[other, valid, "application/json", 404, request],
		[other, "{", "application/json", 404, undefined],
	] as const) {
		const response = await app.request("/api/v1/reviews/rev_1/events", {
			method: "POST",
			headers: { "content-type": type, ...user.headers },
			body,
		});
		expect(response.status).toBe(status);
		expect(transaction.mock.lastCall?.[3]).toEqual(given);
	}
	expect(transaction).toHaveBeenCalledTimes(6);
});

test("C9: a request with no session is refused on every route, before its body is read", async () => {
	const app = new Hono().route("/api/v1", reviewRoutes(memoryHost([await madeUpReview()])));
	const large = { method: "POST", body: "x".repeat(300 * 1024) };
	for (const [path, init] of [
		["/reviews/rev_1", {}],
		["/reviews/rev_x", {}],
		["/reviews/rev_1/events?after=0", {}],
		["/reviews/rev_1/events", large],
		["/snapshots/snap_1/files/file_changed/patch?review=rev_1", {}],
		["/snapshots/snap_1/files/file_changed/patch", {}],
		["/snapshots/snap_1/files/file_changed/anchor?review=rev_1", {}],
		["/snapshots/snap_1/files/file_changed/lines?review=rev_1&side=old&start=1&end=1", {}],
		["/nothing", {}],
	] as const) {
		for (const user of [[], [["x-user", "someone"]]] satisfies Array<Array<[string, string]>>) {
			const headers = new Headers(user);
			const response = await app.request(`/api/v1${path}`, { ...init, headers });
			expect(response.status, path).toBe(401);
			expect(await response.json()).toMatchObject({ code: "unauthenticated" });
		}
	}
});

test("C13: a saved snapshot of version 3 says to run the analysis again", async () => {
	const review = await madeUpReview();
	const old = { ...review, manifest: { ...review.manifest, schemaVersion: "3.3.0" } };
	const app = new Hono().route("/api/v1", reviewRoutes(memoryHost([old])));

	const response = await app.request("/api/v1/reviews/rev_1", { headers: reviewer.headers });

	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({
		code: "incompatible_schema_version",
		found: "3.3.0",
		message: expect.stringContaining("Run the analysis again"),
	});
});

test("C13: a chunked body over the limit is refused, though it names no length", async () => {
	const app = new Hono().route("/api/v1", reviewRoutes(memoryHost([await madeUpReview()])));
	const chunk = new TextEncoder().encode("x".repeat(64 * 1024));
	let sent = 0;
	const body = new ReadableStream({
		pull(controller) {
			sent += 1;
			controller.enqueue(chunk);
			if (sent === 20) {
				controller.close();
			}
		},
	});
	const request = new Request("http://localhost/api/v1/reviews/rev_1/events", {
		method: "POST",
		headers: { ...reviewer.headers, "content-type": "application/json" },
		body,
		duplex: "half",
	} as RequestInit);

	const response = await app.request(request);

	expect(response.status).toBe(413);
	expect(await response.json()).toMatchObject({ code: "invalid_request" });
	// The answer came without reading all 20 chunks.
	expect(sent).toBeLessThan(10);
});

test("nobody undoes a group that someone else marked", async () => {
	const review = await madeUpReview();
	const manifestDigest = `sha256:${"6".repeat(64)}`;
	const pattern: Pattern = {
		id: "cmp_1/replace-text/1",
		ruleId: "replace-text",
		ruleVersion: "1",
		comparisonId: review.manifest.comparison.id,
		manifestDigest,
		candidates: [files.changed],
		matches: [{ fileId: files.changed, occurrences: 1 }],
		exceptions: [],
	};
	const { host } = await setup({ ...review, patterns: [pattern] });
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const statusOf = async (user: MemoryUser["id"], operationId: string, action: ReviewAction) => {
		const response = await app.request("/api/v1/reviews/rev_1/events", {
			method: "POST",
			headers: { "content-type": "application/json", ...headersOf(user) },
			body: JSON.stringify({ operationId, snapshotId: "snap_1", action }),
		});
		return response.status;
	};
	const markGroup: ReviewAction = { kind: "mark-group", patternId: pattern.id, manifestDigest };
	const undoGroup: ReviewAction = { kind: "undo-group", batchId: "op_1" };

	expect(await statusOf("user_1", "op_1", markGroup)).toBe(201);
	expect(await statusOf("user_2", "op_2", undoGroup)).toBe(400);
	expect(await statusOf("user_1", "op_2", undoGroup)).toBe(201);
});

test("C12: an operation ID used on another review is a conflict there", async () => {
	const host = memoryHost([await madeUpReview("rev_1"), await madeUpReview("rev_2")]);
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const request: ReviewEventRequest = {
		operationId: "op_1",
		snapshotId: "snap_1",
		action: { kind: "decide", decision: "approve", body: "" },
	};
	const send = (reviewId: string) =>
		app.request(`/api/v1/reviews/${reviewId}/events`, {
			method: "POST",
			headers: { ...reviewer.headers, "content-type": "application/json" },
			body: JSON.stringify(request),
		});

	expect((await send("rev_1")).status).toBe(201);
	const response = await send("rev_2");

	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ code: "conflict" });
});

test("C17 a review answers the pull request, the checks and the commits its host gives", async () => {
	const host = memoryHost([await madeUpReview()]);
	const pullRequest: PullRequest = {
		id: "pr_7",
		number: 7,
		title: "Retry three times",
		intent: "",
		author: "mira",
		openedAt: "2026-01-02T09:00:00Z",
		commitsUrl: "https://example.com/pull/7/commits",
	};
	for (const given of [
		{ checks: null, commits: null },
		{ pullRequest, checks: null, commits: [] },
		{ pullRequest, checks: [], commits: null },
	]) {
		const app = new Hono().route(
			"/api/v1",
			reviewRoutes({
				...host,
				async review(viewer, reviewId) {
					const held = await host.review(viewer, reviewId);
					return held && { ...held, ...given };
				},
			}),
		);
		const response = await app.request("/api/v1/reviews/rev_1", { headers: reviewer.headers });
		const { checks, commits, pullRequest: answered }: ReviewAnswer = await response.json();
		expect({ checks, commits, pullRequest: answered }).toEqual(given);
	}
});

/** What the first user is answered for a review. */
const answerOf = async (given: MemoryReview) => {
	const app = new Hono().route("/api/v1", reviewRoutes(memoryHost([given])));
	const response = await app.request("/api/v1/reviews/rev_1", { headers: reviewer.headers });
	return (await response.json()) as ReviewAnswer;
};

test("C5: a review names the workspace, the project and the policy its host gives, and no more", async () => {
	const review = await madeUpReview();
	const binding = { workspaceId: "ws_1", projectId: "project_1", policy: "selective-source" };
	const named = { ...binding, workspaceName: "Not for a reader" };
	expect((await answerOf({ ...review, binding: named })).binding).toEqual(binding);
	expect(await answerOf(review)).not.toHaveProperty("binding");
});

test("C11 a review answers the provider check its host gives, and no more", async () => {
	const totals = { files: 340, added: 14_074, removed: 3247 };
	const checks: Array<ProviderCheck> = [
		{ kind: "complete", ...totals },
		{ kind: "incomplete", ...totals, missing: 3 },
		{ kind: "unchecked", reason: "other-commits" },
	];
	const host = memoryHost([await madeUpReview()]);
	const answerWith = async (about: Partial<HeldReview>): Promise<ReviewAnswer> => {
		const app = new Hono().route("/api/v1", reviewRoutes(saying(host, about)));
		return (await app.request("/api/v1/reviews/rev_1", { headers: reviewer.headers })).json();
	};
	for (const check of checks) {
		const providerCheck = { ...check, paths: ["src/not-for-a-reader.ts"] };
		expect((await answerWith({ providerCheck })).providerCheck).toEqual(check);
	}
	expect(await answerWith({})).not.toHaveProperty("providerCheck");
});

test("comparison: C6 the provider check is that of the comparison asked for, and since has none", async () => {
	const review = await madeUpReview();
	const memory = memoryHost([review]);
	memory.move("rev_1", await pushedOn(review));
	const totals = { files: 3, added: 2, removed: 1 };
	const saved = new Map<string, ProviderCheck>([["cmp_1", { kind: "complete", ...totals }]]);
	const host: ReviewHost<MemoryUser> = {
		...memory,
		async review(viewer, reviewId, asked) {
			const held = await memory.review(viewer, reviewId, asked);
			// One host keeps a check by the head, so it has one for the changes since too.
			const id = held?.history?.opened.since ?? held?.manifest.comparison.id ?? "";
			return held && { ...held, providerCheck: saved.get(id) };
		},
	};
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const checkAt = async (query: string) => {
		const response = await app.request(`/api/v1/reviews/rev_1${query}`, {
			headers: reviewer.headers,
		});
		expect(response.status).toBe(200);
		return ((await response.json()) as ReviewAnswer).providerCheck;
	};
	expect(await checkAt("?comparison=cmp_1")).toEqual({ kind: "complete", ...totals });
	expect(await checkAt("")).toBeUndefined();
	expect(await checkAt("?since=cmp_1")).toBeUndefined();
});

test("C16 a newer head is answered as the host gives it, on every comparison a review shows", async () => {
	const review = await madeUpReview();
	const newerHead = "e".repeat(40);
	const host = memoryHost([{ ...review, newerHead }]);
	host.move("rev_1", await pushedOn(review));
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	for (const [query, opened] of [
		["", { comparisonId: "cmp_2" }],
		["?comparison=cmp_1", { comparisonId: "cmp_1" }],
		["?comparison=cmp_2&since=cmp_1", { comparisonId: "cmp_2", since: "cmp_1" }],
	] as const) {
		const response = await app.request(`/api/v1/reviews/rev_1${query}`, {
			headers: reviewer.headers,
		});
		const answer: ReviewAnswer = await response.json();
		expect(answer.history?.opened).toEqual(opened);
		expect(answer.newerHead).toBe(newerHead);
	}
});

test("C16 a host that gives no newer head answers no such field", async () => {
	expect(await answerOf(await madeUpReview())).not.toHaveProperty("newerHead");
});

test("comparison: C5 the changes since a comparison show no work, though a real one has the same ends", async () => {
	const review = await madeUpReview();
	const memory = memoryHost([review]);
	const { id: comparisonId, base, head } = review.manifest.comparison;
	const history: ComparisonHistory = {
		comparisons: [{ kind: "readable", comparisonId, base, head }],
		opened: { comparisonId },
	};
	const clientAt = (opened: ComparisonHistory["opened"]) => {
		const host = saying(memory, { history: { ...history, opened } });
		const app = new Hono().route("/api/v1", reviewRoutes(host));
		return reviewClient((url, init) =>
			app.request(url, { ...init, headers: { ...init?.headers, ...reviewer.headers } }),
		);
	};
	const latest = clientAt({ comparisonId });
	const { snapshotId } = review.manifest;
	const contextDigest = review.manifest.files[0]?.patchDigest ?? "";
	const actions: Array<ReviewAction> = [
		{ kind: "mark-file", fileId: files.changed, contextDigest },
		{ kind: "decide", decision: "approve", body: "" },
	];
	for (const action of actions) {
		await latest.send("rev_1", { operationId: action.kind, snapshotId, action });
	}
	const worked = await latest.review("rev_1");
	expect(worked.marks).toHaveLength(1);
	expect(worked.decision).toBeDefined();
	const since = await clientAt({ comparisonId, since: "cmp_0" }).review("rev_1");
	expect(since.marks).toEqual([]);
	expect(since.decision).toBeUndefined();
});

test("comparison: C6 a history has the fields of the API, and no more of its host's", async () => {
	const comparisons: Array<KnownComparison> = [
		{ kind: "unreadable" },
		{ kind: "readable", comparisonId: "cmp_1", base: "b".repeat(40), head: "c".repeat(40) },
	];
	const history: ComparisonHistory = {
		comparisons,
		reviewedId: "cmp_1",
		opened: { comparisonId: "cmp_1" },
		inLatest: { file_a: "file_b" },
	};
	const own = { path: "not for a reader" };
	const host = saying(memoryHost([await madeUpReview()]), {
		history: {
			...history,
			...own,
			comparisons: comparisons.map((known) => ({ ...known, ...own })),
			opened: { ...history.opened, ...own },
		},
	});
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const response = await app.request("/api/v1/reviews/rev_1", { headers: reviewer.headers });
	expect(((await response.json()) as ReviewAnswer).history).toEqual(history);
});

test("C18 a snapshot of one review isn't read through another, and an earlier one still is", async () => {
	const [first, second] = [await madeUpReview("rev_1"), await madeUpReview("rev_2")];
	const host = memoryHost([first, { ...second, manifest: movedOn(second) }]);
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const statusOf = async (snapshotId: string, reviewId: string) => {
		const path = `/api/v1/snapshots/${snapshotId}/files/file_changed/patch?review=${reviewId}`;
		return (await app.request(path, { headers: reviewer.headers })).status;
	};

	expect(await statusOf("snap_1", "rev_1")).toBe(200);
	expect(await statusOf("snap_2", "rev_2")).toBe(200);
	expect(await statusOf("snap_2", "rev_1")).toBe(404);
	expect(await statusOf("snap_1", "rev_2")).toBe(404);
	host.move("rev_1", movedOn(first));
	expect(await statusOf("snap_1", "rev_1")).toBe(200);
});

test("C18 a host that asks to sign in again is heard before any route", async () => {
	const host = memoryHost([await madeUpReview()]);
	const refusal = { code: "unauthenticated", message: "Sign in again." };
	const refusing = {
		...host,
		viewer: async () => {
			throw new HTTPException(401, { res: Response.json(refusal) });
		},
	};
	const app = new Hono()
		.use((c, next) => {
			c.header("x-request-id", "request_1");
			return next();
		})
		.route("/api/v1", reviewRoutes(refusing));

	const response = await app.request("/api/v1/reviews/rev_1");

	expect(response.status).toBe(401);
	expect(await response.json()).toEqual(refusal);
	expect(response.headers.get("x-request-id")).toBe("request_1");
	expect(host.reported).toEqual([]);
});

test("a long range of lines gives its first 200", async () => {
	const review = await madeUpReview();
	const all = Array.from({ length: 500 }, (_, index) => `line ${index + 1}\n`);
	const texts = { ...review.texts, [blobs.unchanged]: all.join("") };
	const app = new Hono().route("/api/v1", reviewRoutes(memoryHost([{ ...review, texts }])));
	const linesAt = async (start: number, end: number) => {
		const path = `/api/v1/snapshots/snap_1/files/${files.unchanged}/lines`;
		const query = `?review=rev_1&side=new&start=${start}&end=${end}`;
		return (await app.request(path + query, { headers: reviewer.headers })).json();
	};
	for (const [start, end, last] of [
		[1, 200, 200],
		[1, 201, 200],
		[11, 500, 210],
		[490, 900, 500],
	] as const) {
		expect(await linesAt(start, end)).toEqual({
			firstLine: start,
			lines: all.slice(start - 1, last),
		});
	}
});

const checkOf = (result: CheckRun["result"]): CheckRun => ({
	id: `check_${result}`,
	name: "unit",
	revision: "c".repeat(40),
	result,
	output: "",
	completedAt: null,
	evidenceIds: ["ev_1"],
});

/** What the routes answer of a finding that was resolved before a push, by the checks since. */
async function recheckedAfter(latest: NonNullable<MemoryReview["found"]>[string]) {
	const review = await madeUpReview();
	const { evidence } = review;
	const found = { cmp_1: { evidence, checks: [checkOf("failed")] }, cmp_2: latest };
	const { host, move } = await setup({ ...review, found });
	const app = new Hono().route("/api/v1", reviewRoutes(host));
	const client = reviewClient((url, init) =>
		app.request(url, { ...init, headers: { ...init?.headers, ...reviewer.headers } }),
	);
	await client.send("rev_1", {
		operationId: "op_1",
		snapshotId: "snap_1",
		action: { kind: "resolve-finding", evidenceId: "ev_1" },
	});
	await move(await pushedOn(review));
	return client.earlier("rev_1");
}

test("earlier: C7 a finding whose check went away with it is answered with both results", async () => {
	expect(await recheckedAfter({ evidence: [], checks: [] })).toMatchObject({
		findings: [{ evidence: { id: "ev_1" }, isResolved: true }],
		rechecked: [{ evidenceId: "ev_1", check: "unit", before: ["failed"], now: [] }],
	});
});

test("earlier: C7 a host that can't read the checks makes the answer say nothing of them", async () => {
	expect(await recheckedAfter({ evidence: [], checks: null })).toMatchObject({
		findings: [{ evidence: { id: "ev_1" }, isResolved: true }],
		rechecked: [],
	});
});

test("earlier: a host that knows no earlier work answers as for an unknown review", async () => {
	const { host } = await setup(await madeUpReview());
	const app = new Hono().route("/api/v1", reviewRoutes({ ...host, earlier: undefined }));
	const [known, unknown] = await Promise.all(
		["rev_1/earlier", "rev_x"].map((path) => app.request(`/api/v1/reviews/${path}`, reviewer)),
	);
	expect(known?.status).toBe(404);
	expect(await known?.text()).toBe(await unknown?.text());
});
