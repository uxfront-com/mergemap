import { expect, test, vi } from "vitest";

import { withTimeLimit } from "./time-limit";

test("C11 a send ends after 10 seconds with no answer, and a read after 30", async () => {
	const timeout = vi.spyOn(AbortSignal, "timeout");
	const signals: Array<unknown> = [];
	const fetch = withTimeLimit(async (_, init) => {
		signals.push(init?.signal);
		return new Response();
	});
	await fetch("/api/auth/sign-in/social", { method: "POST" });
	await fetch("/api/v1/me");
	expect(timeout.mock.calls).toEqual([[10_000], [30_000]]);
	expect(signals).toEqual(timeout.mock.results.map(({ value }) => value));
	timeout.mockRestore();
});

test("a request's own signal ends it before its time is up, and the limit still holds", async () => {
	const limit = new AbortController();
	const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
	const signals: Array<AbortSignal | null | undefined> = [];
	const fetch = withTimeLimit(async (_, init) => {
		signals.push(init?.signal);
		return new Response();
	});
	const left = new AbortController();
	await fetch("/api/v1/left", { signal: left.signal });
	await fetch("/api/v1/slow", { signal: new AbortController().signal });
	left.abort();
	expect(signals.map((signal) => signal?.aborted)).toEqual([true, false]);
	limit.abort();
	expect(signals.map((signal) => signal?.aborted)).toEqual([true, true]);
	timeout.mockRestore();
});
