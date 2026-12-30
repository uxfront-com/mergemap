import { execFile } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { getEventListeners } from "node:events";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { analyzeWith } from "./analyze";
import type { AnalysisRequest, FileContent } from "./request";
import {
	engineRuns,
	errorOf,
	fakeEngine,
	fileAt,
	requestOf,
	temporaryFolder,
	written,
} from "./test-support";

/** What the fake engine prints that no message may repeat. */
const MARKER = "secretSource";
/** How long after its cause a call may take to end. */
const END_MS = 1000;

/** How a process of its own ended. */
interface ChildEnd {
	code: number | null;
	signal: NodeJS.Signals | null;
	output: string;
	errors: string;
}

/** Runs a task of `child.ts` in another process. */
function runChild(task: string, folder: string) {
	let child: ChildProcess | undefined;
	const end = new Promise<ChildEnd>((resolve) => {
		const started = execFile(
			process.execPath,
			[join(import.meta.dirname, "run-child.mjs"), task, folder],
			(_error, output, errors) =>
				resolve({ code: started.exitCode, signal: started.signalCode, output, errors }),
		);
		child = started;
	});
	return { end, kill: (signal: NodeJS.Signals) => child?.kill(signal) };
}

let folder: string;
let remove: () => void;
beforeEach(() => {
	({ folder, remove } = temporaryFolder());
});
afterEach(() => remove());

const analyzeAs = (behavior: string, request: Partial<AnalysisRequest> = {}, timeLimit?: number) =>
	analyzeWith(fakeEngine(behavior, folder), { ...requestOf(2), ...request }, timeLimit);

/** Gives more text than a pipe holds. */
const readMuch = async (): Promise<FileContent> => ({
	content: "text",
	text: "a".repeat(5_000_000),
});

describe("a whole answer", () => {
	test("has every message, and ends with `complete`", async () => {
		const { messages, leftOut, log } = await analyzeAs("answer");
		expect(messages.map(({ type }) => type)).toEqual(["coverage", "coverage", "complete"]);
		expect(messages.at(-1)).toMatchObject({ analyzers: [{ id: "fake-engine", version: "1" }] });
		expect({ leftOut, log }).toEqual({ leftOut: 0, log: "" });
	});

	test("tells the two sides of a file apart", async () => {
		const changed = [fileAt(0), { ...fileAt(0), side: "old" as const }];
		const { messages } = await analyzeAs("answer", { changed });
		expect(messages).toMatchObject([{ side: "new" }, { side: "old" }, { type: "complete" }]);
	});

	test("is the same when it comes a byte at a time", async () => {
		const { messages } = await analyzeAs("answer in small pieces", { changed: [fileAt(0)] });
		expect(messages).toMatchObject([
			{ type: "diagnostic", message: "é😀" },
			{ type: "coverage" },
			{ type: "complete" },
		]);
	});

	test("keeps calls that run at once apart", async () => {
		const calls = Array.from({ length: 8 }, async (_, index) => {
			const { messages } = await analyzeAs("answer", { changed: [fileAt(index)] });
			return messages[0];
		});
		expect(await Promise.all(calls)).toMatchObject(
			Array.from({ length: 8 }, (_, index) => ({
				coverage: { scope: { fileId: `file_${index}` } },
			})),
		);
	});
});

test("text split into chunks reaches the engine whole", async () => {
	const texts = ["中😀é".repeat(100_000), `a${"😀".repeat(100_000)}`];
	const { messages } = await analyzeAs("digests", {
		read: async ({ fileId }) => ({ content: "text", text: texts[Number(fileId.slice(5))] ?? "" }),
	});
	expect(messages.slice(0, 2)).toMatchObject(
		texts.map((text, index) => ({
			message: `file_${index} ${createHash("sha256").update(text).digest("hex")}`,
		})),
	);
});

describe("an incomplete answer", () => {
	test.each([
		["failed", "failed", "The engine refused the analysis: The request is odd."],
		["complete with exit code 3", "crashed", "The engine ended with exit code 3."],
		["no complete", "crashed", "The engine ended before its answer was complete."],
		["killed", "crashed", "The engine ended on SIGKILL."],
		["cut line", "crashed", "The engine ended in the middle of line 3."],
	])("is an error: %s", async (behavior, code, message) => {
		expect(await errorOf(analyzeAs(behavior))).toMatchObject({ code, message });
	});
});

describe("an invalid line", () => {
	test.each([
		["not JSON", "Line 1 of the engine's answer isn't JSON."],
		["not UTF-8", "Line 1 of the engine's answer isn't JSON."],
		["invalid message", "Line 1 of the engine's answer isn't a message of the contract."],
		["another request", "Line 1 of the engine's answer is for another request."],
		[
			"caller's message",
			"Line 1 of the engine's answer is a `end` message, which only a caller sends.",
		],
		["long line", "Line 1 of the engine's answer is over 1048576 bytes."],
		["message after complete", "Line 4 of the engine's answer follows its `complete` message."],
	])("is an error that doesn't quote it: %s", async (behavior, message) => {
		const error = await errorOf(analyzeAs(behavior));
		expect(error).toMatchObject({ code: "invalid-answer", message });
		expect(error.cause).toBeUndefined();
	});
});

describe("coverage", () => {
	test.each([
		[
			"missing coverage",
			"The engine gave no coverage for 1 of 2 files. The first is the new side of file_1.",
		],
		["unsent coverage", "The engine covered the new side of file_unsent, which it wasn't sent."],
		["second coverage", "The engine covered the new side of file_0 twice."],
	])("is held to the files sent: %s", async (behavior, message) => {
		expect(await errorOf(analyzeAs(behavior))).toMatchObject({ code: "invalid-answer", message });
	});

	test("of a project root is part of the answer", async () => {
		const { messages } = await analyzeAs("root coverage");
		expect(messages[0]).toMatchObject({
			type: "coverage",
			coverage: { scope: { kind: "root", path: "packages/app" } },
		});
	});
});

describe("a cancel", () => {
	let controller: AbortController;
	let abortedAt: number;
	beforeEach(() => {
		controller = new AbortController();
	});
	const abort = () => {
		abortedAt = performance.now();
		controller.abort();
	};
	/** Checks that a call ends as cancelled in time, with its engine gone. */
	const expectCancelled = async (call: Promise<unknown>) => {
		const error = await errorOf(call);
		expect(performance.now() - abortedAt).toBeLessThan(END_MS);
		expect(error).toMatchObject({ code: "cancelled", message: "The analysis was cancelled." });
		expect(engineRuns(folder)).toBe(false);
	};
	test("before the start starts nothing", async () => {
		abort();
		await expectCancelled(analyzeAs("answer", { signal: controller.signal }));
		await sleep(200);
		expect(readdirSync(folder)).toEqual([]);
	});

	test("while sending ends the engine", async () => {
		const files = Array.from({ length: 100 }, (_, index) => fileAt(index));
		await expectCancelled(
			analyzeAs("slow", {
				changed: files,
				signal: controller.signal,
				read: async (file) => {
					if (file === files[5]) {
						abort();
					}
					return readMuch();
				},
			}),
		);
	});

	test("during analysis ends an engine that ignores every polite stop", async () => {
		const call = analyzeAs("hang", { signal: controller.signal });
		await written(folder, "read");
		abort();
		await expectCancelled(call);
	});

	test("ends an engine that reads no input", async () => {
		const call = analyzeAs("deaf", { signal: controller.signal, read: readMuch });
		await written(folder, "pid");
		abort();
		await expectCancelled(call);
	});

	test("ends an engine that has answered and doesn't exit", async () => {
		const call = analyzeAs("answer, then stay", { signal: controller.signal });
		await written(folder, "read");
		abort();
		await expectCancelled(call);
	});

	test("doesn't wait for a `read` that never answers", async () => {
		const call = analyzeAs("hang", {
			signal: controller.signal,
			read: () => new Promise(() => {}),
		});
		await written(folder, "pid");
		abort();
		await expectCancelled(call);
	});
});

describe("other ends", () => {
	test("a `read` that throws ends the call with its cause", async () => {
		const cause = new Error("The disk is gone.");
		const error = await errorOf(analyzeAs("hang", { read: () => Promise.reject(cause) }));
		expect(error).toMatchObject({
			code: "read-failed",
			message: "The new side of file_0 couldn't be read.",
			cause,
		});
		expect(engineRuns(folder)).toBe(false);
	});

	test("a `read` that fails after the engine crashed changes nothing", async () => {
		const FAILS_AFTER_MS = 600;
		const started = performance.now();
		const error = await errorOf(
			analyzeAs("closed input", {
				read: async () => {
					await sleep(FAILS_AFTER_MS);
					throw new Error("late");
				},
			}),
		);
		expect(performance.now() - started).toBeLessThan(FAILS_AFTER_MS);
		expect(error).toMatchObject({ code: "crashed", message: "The engine ended with exit code 9." });
		// An unhandled rejection would fail the run.
		await sleep(FAILS_AFTER_MS);
	});

	test("an abort that also fails `read` is reported as the abort", async () => {
		const controller = new AbortController();
		const { signal } = controller;
		const read = async (): Promise<FileContent> => {
			controller.abort();
			throw new Error("aborted too");
		};
		expect(await errorOf(analyzeAs("hang", { signal, read }))).toMatchObject({
			code: "cancelled",
		});
	});

	test("a signal that outlives the call keeps no listener of it", async () => {
		const { signal } = new AbortController();
		await analyzeAs("answer", { signal });
		expect(getEventListeners(signal, "abort")).toEqual([]);
	});

	test("an engine that closes its input is judged by its exit code", async () => {
		expect(await errorOf(analyzeAs("closed input", { read: readMuch }))).toMatchObject({
			code: "crashed",
			message: "The engine ended with exit code 9.",
		});
	});

	test("an engine that never answers runs out of time", async () => {
		expect(await errorOf(analyzeAs("hang", {}, 300))).toMatchObject({
			code: "timed-out",
			message: "The engine gave no answer in 0.3 seconds.",
		});
		expect(engineRuns(folder)).toBe(false);
	});

	test("an engine that can't be started is a crash", async () => {
		const program = { file: `${folder}/nothing-here`, args: [] };
		expect(await errorOf(analyzeWith(program, requestOf(1)))).toMatchObject({
			code: "crashed",
			message: "The engine couldn't be started.",
			cause: { code: "ENOENT" },
		});
	});

	test("an engine whose path no system takes is a crash too", async () => {
		const program = { file: "nothing\0here", args: [] };
		expect(await errorOf(analyzeWith(program, requestOf(1)))).toMatchObject({
			code: "crashed",
			message: "The engine couldn't be started.",
			cause: { code: "ERR_INVALID_ARG_VALUE" },
		});
	});

	test("the engine gets none of the caller's environment", async () => {
		const { log } = await analyzeAs("environment");
		// macOS adds this one to every process.
		expect(JSON.parse(log).filter((name: string) => name !== "__CF_USER_TEXT_ENCODING")).toEqual(
			[],
		);
	});
});

test("memory stays under 256 MiB while over 500 MiB goes to an engine that reads slowly", async () => {
	const { output, errors } = await runChild("sendMuch", folder).end;
	expect(errors).toBe("");
	const { sent, growth } = JSON.parse(output);
	expect(sent).toBeGreaterThan(500 * 1024 * 1024);
	expect(growth).toBeLessThan(256 * 1024 * 1024);
});

/** How many listeners each event the guard uses has. */
const listeners = () =>
	["exit", "SIGINT", "SIGTERM", "SIGHUP"].map((name) => process.listenerCount(name));

/** The count before any test has run an engine. */
const listenersAtFirst = listeners();

/** Waits for an engine whose Node process has ended. */
const expectGone = () => expect.poll(() => engineRuns(folder), { timeout: END_MS }).toBe(false);

describe("no engine left", () => {
	test.each([
		["success", "answer"],
		["error", "long line"],
	])("after %s, and no listener either", async (_name, behavior) => {
		await analyzeAs(behavior).catch(() => {});
		await written(folder, "pid");
		expect(engineRuns(folder)).toBe(false);
		expect(listeners()).toEqual(listenersAtFirst);
	});

	test("after an abort", async () => {
		const controller = new AbortController();
		const call = analyzeAs("deaf", { signal: controller.signal });
		await written(folder, "pid");
		expect(engineRuns(folder)).toBe(true);
		controller.abort();
		await errorOf(call);
		expect(engineRuns(folder)).toBe(false);
	});

	test("while another call ends first, the guard stays on", async () => {
		const controller = new AbortController();
		const call = analyzeAs("deaf", { signal: controller.signal });
		await written(folder, "pid");
		const other = temporaryFolder();
		await analyzeWith(fakeEngine("answer", other.folder), requestOf(1));
		other.remove();
		expect(listeners()).toEqual(listenersAtFirst.map((count) => count + 1));
		controller.abort();
		await errorOf(call);
		expect(listeners()).toEqual(listenersAtFirst);
	});

	test("after Node exits", async () => {
		expect(await runChild("exit", folder).end).toMatchObject({ code: 0, errors: "" });
		await written(folder, "pid");
		await expectGone();
	});

	test.each(["SIGINT", "SIGTERM", "SIGHUP"] as const)("after Node ends on %s", async (signal) => {
		const child = runChild("wait", folder);
		await written(folder, "pid");
		child.kill(signal);
		expect(await child.end).toMatchObject({ code: null, signal });
		await expectGone();
	});
});

test("a caller that handles SIGINT itself keeps running, and gets its own reason", async () => {
	const child = runChild("handle", folder);
	await written(folder, "pid");
	child.kill("SIGINT");
	expect(await child.end).toMatchObject({
		code: 0,
		output: "1 signal, then cancelled",
	});
	expect(engineRuns(folder)).toBe(false);
});

test("a caller that handles SIGINT once finishes its cleanup", async () => {
	const child = runChild("handleOnce", folder);
	await written(folder, "pid");
	child.kill("SIGINT");
	expect(await child.end).toMatchObject({ code: 0, signal: null, output: "cleaned up" });
	expect(engineRuns(folder)).toBe(false);
});

describe("standard error", () => {
	test("never blocks the answer, and its last 64 KiB reach the caller", async () => {
		const { messages, log } = await analyzeAs("noisy");
		expect(messages).toHaveLength(3);
		expect(Buffer.byteLength(log)).toBe(65_536);
		expect(log.endsWith(MARKER)).toBe(true);
	});

	test("comes with an error, whose message holds none of it", async () => {
		const error = await errorOf(analyzeAs("noisy, then not JSON"));
		expect(error.code).toBe("invalid-answer");
		expect(error.log).toContain(MARKER);
		expect(error.message).not.toContain(MARKER);
	});
});
