import { execFile } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { AnalyzerError } from "./error";
import type { Program } from "./process";
import type { AnalysisFile, AnalysisRequest } from "./request";

const POLL_MS = 10;

/** A new folder for one engine, and how to remove it. */
export function temporaryFolder() {
	const folder = mkdtempSync(join(tmpdir(), "mergemap-analyzer-"));
	return { folder, remove: () => rmSync(folder, { recursive: true, force: true }) };
}

/** `fake-engine.mjs` with one of its behaviors. */
export const fakeEngine = (behavior: string, folder: string): Program => ({
	file: process.execPath,
	args: [join(import.meta.dirname, "fake-engine.mjs"), behavior, folder],
});

export const fileAt = (index: number): AnalysisFile => ({
	fileId: `file_${index}`,
	side: "new",
	path: `src/${index}.ts`,
	blob: "c".repeat(40),
});

/** A request with this many changed files, each a short text. */
export const requestOf = (files: number): AnalysisRequest => ({
	base: "a".repeat(40),
	head: "b".repeat(40),
	changed: Array.from({ length: files }, (_, index) => fileAt(index)),
	read: async () => ({ content: "text", text: "export {};\n" }),
});

/** Waits for a file an engine writes into its folder. */
export async function written(folder: string, name: "pid" | "read"): Promise<void> {
	while (!existsSync(join(folder, name))) {
		await sleep(POLL_MS);
	}
}

/** Whether the engine that wrote its ID into a folder still runs. */
export function engineRuns(folder: string): boolean {
	try {
		process.kill(Number(readFileSync(join(folder, "pid"), "utf8")), 0);
		return true;
	} catch {
		return false;
	}
}

/** The error a call ends with. */
export async function errorOf(call: Promise<unknown>): Promise<AnalyzerError> {
	try {
		await call;
	} catch (error) {
		return error as AnalyzerError;
	}
	throw new Error("The call gave a result.");
}

/** How a process of its own ended. */
export interface ChildEnd {
	code: number | null;
	signal: NodeJS.Signals | null;
	output: string;
	errors: string;
}

/** Runs a task of `child.ts` in another process. */
export function runChild(task: string, folder: string) {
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
