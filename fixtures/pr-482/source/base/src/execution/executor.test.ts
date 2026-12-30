import { expect, test } from "vitest";

import { Executor } from "./executor";
import type { Step } from "./executor";

const step = (perform: Step["perform"]): Step => ({ id: "a/1", workflow: "a", perform });

test("a step that ends well gives its output", async () => {
	const outcome = await new Executor().run(step(async () => ({ sent: 3 })));
	expect(outcome).toEqual({ status: "succeeded", output: { sent: 3 } });
});

test("a step that throws fails", async () => {
	const cause = new Error("The service is down.");
	const outcome = await new Executor().run(step(() => Promise.reject(cause)));
	expect(outcome).toEqual({ status: "failed", cause });
});
