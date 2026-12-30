import { expect, test, vi } from "vitest";

import { Executor } from "./executor";
import type { Step } from "./executor";

const bookNextRun = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./scheduler", () => ({ bookNextRun }));

const step = (perform: Step["perform"], failures = 0): Step => ({
	id: "a/1",
	workflow: "a",
	failures,
	perform,
});
const down = () => Promise.reject(new Error("The service is down."));

test("a step that ends well gives its output", async () => {
	const outcome = await new Executor().run(step(async () => ({ sent: 3 })));
	expect(outcome).toEqual({ status: "succeeded", output: { sent: 3 } });
});

test("a step that throws is booked to run again", async () => {
	const outcome = await new Executor().run(step(down));
	expect(outcome).toMatchObject({ status: "retrying" });
	expect(bookNextRun).toHaveBeenCalledWith("a/1", 1);
});

test("a step that failed too often fails for good", async () => {
	const outcome = await new Executor().run(step(down, 3));
	expect(outcome).toMatchObject({ status: "failed" });
});

test("a step cancelled while it waits isn't booked", async () => {
	bookNextRun.mockClear();
	const executor = new Executor();
	const running = executor.run(step(down));
	await vi.waitFor(() => expect(executor.active).toEqual(["a/1"]));
	executor.cancel("a/1");
	await running;
	expect(bookNextRun).not.toHaveBeenCalled();
});
