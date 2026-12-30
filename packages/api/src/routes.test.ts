import type { ReviewEventRequest } from "@mergemap/contracts";
import { Hono } from "hono";
import { expect, test } from "vitest";

import { hostCases, sharedHostCases } from "./host-cases";
import { madeUpReview } from "./made-up-review";
import type { MadeUpReview } from "./made-up-review";
import { headersOf, memoryHost } from "./memory-host";
import type { MemoryReview } from "./memory-host";
import { reviewRoutes } from "./routes";

const reviewer = { id: "user_1", headers: headersOf("user_1") };
const other = { id: "user_2", headers: headersOf("user_2") };

async function setup(review: MadeUpReview, viewerIds?: MemoryReview["viewerIds"]) {
	const host = memoryHost([{ ...review, viewerIds }]);
	return {
		host,
		reviewer,
		other,
		move: async (manifest: MemoryReview["manifest"]) => host.move(review.reviewId, manifest),
	};
}

hostCases((review) => setup(review));
sharedHostCases((review, { shared }) => setup(review, shared ? undefined : ["user_1"]));

test("C9: a request with no session is refused on every route, before its body is read", async () => {
	const app = new Hono().route("/api/v1", reviewRoutes(memoryHost([await madeUpReview()])));
	const large = { method: "POST", body: "x".repeat(300 * 1024) };
	for (const [path, init] of [
		["/reviews/rev_1", {}],
		["/reviews/rev_x", {}],
		["/reviews/rev_1/events?after=0", {}],
		["/reviews/rev_1/events", large],
		["/snapshots/snap_1/files/file_changed/patch", {}],
		["/snapshots/snap_1/files/file_changed/anchor", {}],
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
