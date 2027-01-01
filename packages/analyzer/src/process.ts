import { spawn } from "node:child_process";
import type { ChildProcess, ChildProcessWithoutNullStreams } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import { AnalyzerError } from "./error";

/** How long one analysis may take before it counts as hung. */
export const TIME_LIMIT_MS = 420_000;
/** How much of the end of the engine's standard error is kept, in bytes. */
const LOG_LIMIT = 64 * 1024;

/** A program and its arguments. */
export interface Program {
	file: string;
	args: Array<string>;
}

/** What goes to a program and what takes its output. Whatever these throw ends the program. */
export interface Exchange<T> {
	input: AsyncIterable<string>;
	receive(chunk: Buffer): void;
	/** Makes the result, once the program has ended well. */
	finish(): T;
	signal: AbortSignal | undefined;
	timeLimit: number;
}

const running = new Set<ChildProcess>();
const endingSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

function killRunning(): void {
	for (const child of running) {
		child.kill("SIGKILL");
	}
}

function removeGuard(): void {
	process.off("exit", killRunning);
	for (const signal of endingSignals) {
		process.off(signal, endOnSignal);
	}
}

/** Kills the engines, then lets the signal do what it would have done without this listener. */
function endOnSignal(signal: NodeJS.Signals): void {
	killRunning();
	removeGuard();
	if (process.listenerCount(signal) === 0) {
		process.kill(process.pid, signal);
	}
}

/** Keeps a program from outliving this process. Returns what to call once the program is gone. */
function guard(child: ChildProcess): () => void {
	// Taken off first, since a signal or another program can have left it either way.
	removeGuard();
	process.on("exit", killRunning);
	for (const signal of endingSignals) {
		// Before the caller's own, since Node takes a `once` listener off as it calls it, and
		// `endOnSignal` would then count none.
		process.prependListener(signal, endOnSignal);
	}
	running.add(child);
	return () => {
		running.delete(child);
		if (running.size === 0) {
			removeGuard();
		}
	};
}

const cancelled = (): AnalyzerError =>
	new AnalyzerError("cancelled", "The analysis was cancelled.");

const cannotStart = (cause: unknown): AnalyzerError =>
	new AnalyzerError("crashed", "The engine couldn't be started.", { cause });

/**
 * Runs a program to its end, and returns its result and the last of its standard error. It settles
 * once the program is gone, and the first thing that went wrong is the one it reports.
 *
 * @throws AnalyzerError `cancelled`, `timed-out` or `crashed`, or what the exchange threw.
 */
export function run<T>(
	program: Program,
	exchange: Exchange<T>,
): Promise<{ result: T; log: string }> {
	const { input, receive, finish, signal, timeLimit } = exchange;
	return new Promise((settle, reject) => {
		if (signal?.aborted) {
			reject(cancelled());
			return;
		}
		let child: ChildProcessWithoutNullStreams;
		try {
			// An empty environment, so the engine holds none of the caller's credentials.
			child = spawn(program.file, program.args, { env: {} });
		} catch (error) {
			reject(cannotStart(error));
			return;
		}
		if (child.pid === undefined) {
			// The error event says why, and the streams may not exist.
			child.on("error", (error) => reject(cannotStart(error)));
			return;
		}
		const release = guard(child);

		let failure: { error: unknown } | undefined;
		const fail = (error: unknown) => {
			failure ??= { error };
			child.kill("SIGKILL");
		};
		const cancel = () => fail(cancelled());
		signal?.addEventListener("abort", cancel);
		const timer = setTimeout(
			() =>
				fail(
					new AnalyzerError(
						"timed-out",
						`The engine gave no answer in ${timeLimit / 1000} seconds.`,
					),
				),
			timeLimit,
		);
		child.on("error", fail);

		let log: Buffer = Buffer.alloc(0);
		child.stderr.on("data", (chunk: Buffer) => {
			log = Buffer.concat([log, chunk]).subarray(-LOG_LIMIT);
		});
		child.stdout.on("data", (chunk: Buffer) => {
			try {
				receive(chunk);
			} catch (error) {
				fail(error);
			}
		});
		// One line of read-ahead, so a slow engine holds back the reading of files.
		pipeline(Readable.from(input, { highWaterMark: 1 }), child.stdin).catch((error: unknown) => {
			// Any other error is of the pipe: the engine closed its input, and its answer or its exit
			// code says why.
			if (error instanceof AnalyzerError) {
				fail(error);
			}
		});

		child.on("close", (code, killedBy) => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", cancel);
			release();
			const text = log.toString();
			try {
				if (failure !== undefined) {
					throw failure.error;
				}
				if (code !== 0) {
					const how = killedBy === null ? `with exit code ${code}` : `on ${killedBy}`;
					throw new AnalyzerError("crashed", `The engine ended ${how}.`);
				}
				settle({ result: finish(), log: text });
			} catch (error) {
				reject(
					error instanceof AnalyzerError
						? new AnalyzerError(error.code, error.message, { log: text, cause: error.cause })
						: error,
				);
			}
		});
	});
}
