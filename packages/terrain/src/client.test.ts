import { afterEach, expect, test, vi } from "vitest";

import { createLayoutWorker } from "./client";
import { reviewOf } from "./test-support";

/** A worker that never answers, and fails when a test says so. */
class SilentWorker extends EventTarget {
	static last: SilentWorker | undefined;
	terminated = false;

	constructor() {
		super();
		SilentWorker.last = this;
	}

	postMessage(message: unknown): void {
		structuredClone(message);
	}

	terminate(): void {
		this.terminated = true;
	}
}

function silentClient() {
	vi.stubGlobal("Worker", SilentWorker);
	return createLayoutWorker();
}

afterEach(() => {
	vi.unstubAllGlobals();
});

test("a worker that crashes rejects each open layout, and each later one", async () => {
	const client = silentClient();
	const open = [client.layout(reviewOf([1])), client.layout(reviewOf([2]))];
	const failure = Object.assign(new Event("error"), { message: "out of memory" });
	SilentWorker.last?.dispatchEvent(failure);

	for (const layout of [...open, client.layout(reviewOf([1]))]) {
		await expect(layout).rejects.toThrow("The layout worker failed: out of memory.");
	}
	expect(SilentWorker.last?.terminated).toBe(true);
});

test("a message that can't be read rejects each open layout", async () => {
	const client = silentClient();
	const layout = client.layout(reviewOf([1]));
	SilentWorker.last?.dispatchEvent(new Event("messageerror"));

	await expect(layout).rejects.toThrow("can't be read");
});

test("a closed worker rejects each open layout, and each later one", async () => {
	const client = silentClient();
	const layout = client.layout(reviewOf([1]));
	client.close();

	await expect(layout).rejects.toThrow("The layout worker was closed.");
	await expect(client.layout(reviewOf([1]))).rejects.toThrow("The layout worker was closed.");
	expect(SilentWorker.last?.terminated).toBe(true);
});

test("an input that can't be cloned rejects its own layout only", async () => {
	const client = silentClient();
	const input = { ...reviewOf([1]), extra: () => 0 };

	await expect(client.layout(input)).rejects.toThrow("could not be cloned");
	const layout = client.layout(reviewOf([1]));
	client.close();
	await expect(layout).rejects.toThrow("closed");
});
