import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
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

/**
 * Waits for a file an engine writes into its folder. `pid` counts once it holds the ID, since the
 * file is there, empty, a moment before. `read` never holds anything.
 */
export async function written(folder: string, name: "pid" | "read"): Promise<void> {
	const leastBytes = name === "pid" ? 1 : 0;
	const bytes = () => statSync(join(folder, name), { throwIfNoEntry: false })?.size ?? -1;
	while (bytes() < leastBytes) {
		await sleep(POLL_MS);
	}
}

/** Whether the engine that wrote its ID into a folder still runs. */
export function engineRuns(folder: string): boolean {
	try {
		const id = Number(readFileSync(join(folder, "pid"), "utf8"));
		// An empty file gives 0, which is this process's own group and always answers.
		return id > 0 && process.kill(id, 0);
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
