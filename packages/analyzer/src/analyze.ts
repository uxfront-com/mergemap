import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";

import { readAnswer } from "./answer";
import type { AnswerMessage } from "./answer";
import { AnalyzerError } from "./error";
import { enginePath, outputFolder, platforms, targetOf, thisPlatform } from "./platforms";
import { run, TIME_LIMIT_MS } from "./process";
import type { Program } from "./process";
import { planRequest } from "./request";
import type { AnalysisRequest } from "./request";

/** A complete analysis. */
export interface Analysis {
	/** The engine's messages, as it sent them. The last one is always its `complete`. */
	messages: Array<AnswerMessage>;
	/** How many unchanged files weren't sent. */
	leftOut: number;
	/** The last 64 KiB of the engine's standard error. It can hold source. */
	log: string;
}

/**
 * Finds the engine built for a platform.
 *
 * @throws AnalyzerError `unsupported-platform` or `engine-missing`.
 */
export function findEngine(platform = thisPlatform, folder = outputFolder): Program {
	const target = targetOf(platform);
	if (target === undefined) {
		throw new AnalyzerError(
			"unsupported-platform",
			`Mergemap has no engine for ${platform}. It runs on ${Object.keys(platforms).join(", ")}.`,
		);
	}
	const file = enginePath(target, folder);
	if (!existsSync(file)) {
		throw new AnalyzerError(
			"engine-missing",
			`The engine for ${platform} isn't built. Run \`pnpm run build\` in Mergemap's repository.`,
		);
	}
	return { file, args: [] };
}

/** Runs one analysis on a given engine. */
export async function analyzeWith(
	engine: Program,
	request: AnalysisRequest,
	timeLimit = TIME_LIMIT_MS,
): Promise<Analysis> {
	const requestId = `req_${randomUUID()}`;
	const { files, leftOut, lines } = planRequest(requestId, request);
	const answer = readAnswer(requestId, files);
	const { result, log } = await run(engine, {
		input: lines(),
		receive: answer.receive,
		finish: answer.finish,
		signal: request.signal,
		timeLimit,
	});
	return { messages: result, leftOut, log };
}

/**
 * Analyzes the files of a comparison. It gives a complete analysis or an error, never a part of
 * one, and settles once the engine's process is gone. It writes nothing to disk.
 *
 * @throws AnalyzerError with a `code` that says what went wrong.
 *
 * @example
 * const { messages } = await analyze({ base, head, changed, read: (file) => contentOf(file.blob) });
 */
export async function analyze(request: AnalysisRequest): Promise<Analysis> {
	return analyzeWith(findEngine(), request);
}
