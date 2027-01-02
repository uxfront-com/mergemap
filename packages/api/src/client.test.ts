import type { ReviewEventRequest } from "@mergemap/contracts";
import { Hono } from "hono";
import { expect, test } from "vitest";

import { ReviewApiError, reviewClient } from "./client";
import type { Fetch } from "./client";
import { files, madeUpReview } from "./made-up-review";
import { headersOf, memoryHost } from "./memory-host";
import { reviewRoutes } from "./routes";

/** A client on the routes of the made-up host, as its first user. */
async function clientOn(reviewId = "rev_1") {
	const review = await madeUpReview(reviewId);
	const app = new Hono().route("/api/v1", reviewRoutes(memoryHost([review])));
	const fetch: Fetch = (url, init) =>
		app.request(url, { ...init, headers: { ...init?.headers, ...headersOf("user_1") } });
	return { client: reviewClient(fetch), review };
}

const mark: ReviewEventRequest = {
	operationId: "op_1",
	snapshotId: "snap_1",
	action: {
		kind: "mark-file",
		fileId: files.changed,
		contextDigest: `sha256:${"5".repeat(64)}`,
	},
};

/** What a call throws, which has to be an error. */
async function errorOf(call: Promise<object>): Promise<Error> {
	try {
		await call;
	} catch (error) {
		if (error instanceof Error) {
			return error;
		}
	}
	throw new Error("The call threw no error.");
}

test("C11: the client has a function for each route", async () => {
	const { client, review } = await clientOn();

	expect((await client.review("rev_1")).manifest).toEqual(review.manifest);
	expect(await client.patch("rev_1", "snap_1", files.changed)).toEqual(review.patches[0]);
	expect((await client.anchor("rev_1", "snap_1", files.changed)).target).toEqual({ kind: "file" });
	const line = { side: "old", number: 2 } as const;
	expect((await client.anchor("rev_1", "snap_1", files.changed, line)).target).toMatchObject({
		side: "old",
		startLine: 2,
	});
	const range = { side: "old", startLine: 2, endLine: 9 } as const;
	expect(await client.lines("rev_1", "snap_1", files.changed, range)).toEqual({
		firstLine: 2,
		lines: ["export const retries = 2;\n", "export function run() {}\n"],
	});
	const { event } = await client.send("rev_1", mark);
	expect((await client.send("rev_1", mark)).event).toEqual(event);
	expect(await client.events("rev_1", 0)).toEqual({ events: [event], cursor: 1 });
	expect(await client.earlier("rev_1")).toMatchObject({ comparisonId: "cmp_1", comments: [] });
});

test("C11: an ID with a slash, a space or a question mark reaches its review", async () => {
	const reviewId = "team/rev 1?x=1&y=2#3";
	const { client, review } = await clientOn(reviewId);
	expect((await client.review(reviewId)).id).toBe(reviewId);
	expect(await client.patch(reviewId, "snap_1", files.changed)).toEqual(review.patches[0]);
	const line = { side: "new", number: 1 } as const;
	expect(await client.anchor(reviewId, "snap_1", files.changed, line)).toMatchObject({
		target: { side: "new", startLine: 1 },
	});
});

test("C13: an error of the API is thrown with the contract's code", async () => {
	const { client } = await clientOn();

	const lost = await errorOf(client.patch("rev_1", "snap_1", files.lost));
	expect(lost).toBeInstanceOf(ReviewApiError);
	expect(lost).toMatchObject({ status: 404, code: "unavailable", error: { reason: "missing" } });
	const stale = { ...mark, snapshotId: "snap_0" };
	expect(await errorOf(client.send("rev_1", stale))).toMatchObject({ code: "conflict" });
	expect(await errorOf(client.events("rev_1", 9))).toMatchObject({ code: "cursor_expired" });
});

test("comparison: each read names the comparison it asks for, and none when it asks for none", async () => {
	const asked: Array<string> = [];
	const client = reviewClient((url) => {
		asked.push(url);
		return Response.json({});
	}, "");
	const range = { side: "new", startLine: 1, endLine: 2 } as const;
	for (const at of [{ comparisonId: "a&b", since: "c" }, { since: "c" }, undefined]) {
		await client.review("r", at);
		await client.patch("r", "s", "f", undefined, at);
		await client.anchor("r", "s", "f", { side: "new", number: 3 }, at);
		await client.lines("r", "s", "f", range, at);
	}
	const file = "/snapshots/s/files/f";
	const reads = (query: string) => [
		`/reviews/r${query && `?${query.slice(1)}`}`,
		`${file}/patch?review=r${query}`,
		`${file}/anchor?review=r&side=new&line=3${query}`,
		`${file}/lines?review=r&side=new&start=1&end=2${query}`,
	];
	expect(asked).toEqual([
		...reads("&comparison=a%26b&since=c"),
		...reads("&since=c"),
		...reads(""),
	]);
});

test("C13: a failure in anyone else's words is an unexpected one, and shows none of them", async () => {
	for (const body of ["<h1>Bad gateway at /srv/app</h1>", "", `{"code":"teapot","message":"x"}`]) {
		const client = reviewClient(() => new Response(body, { status: 502 }));
		expect(await errorOf(client.review("rev_1"))).toMatchObject({
			status: 502,
			code: "internal_error",
			message: "The server gave an answer Mergemap can't read.",
		});
	}
});

test("C12: an error holds the seconds the answer asked to wait, and nothing when it asked for none", async () => {
	for (const [header, retryAfter] of [
		["30", 30],
		["0", undefined],
		["-1", undefined],
		["1.5", undefined],
		["Wed, 21 Oct 2026 07:28:00 GMT", undefined],
		["99999999999", undefined],
		[undefined, undefined],
	] as const) {
		const headers = new Headers(header === undefined ? {} : { "retry-after": header });
		const client = reviewClient(() => new Response("", { status: 429, headers }));
		expect(await errorOf(client.review("rev_1")), header).toMatchObject({
			status: 429,
			retryAfter,
		});
	}
});

test("C13: an error of fetch itself passes through", async () => {
	const gone = new TypeError("fetch failed");
	const client = reviewClient(() => Promise.reject(gone));
	expect(await errorOf(client.review("rev_1"))).toBe(gone);
});
