import type {
	AnalyzerMessage,
	CoverageMessage,
	DiagnosticMessage,
	FactsMessage,
	Producer,
} from "@mergemap/contracts";

import { SnapshotError } from "./error";

/** A side of the comparison: `old` is the base and `new` is the head. */
export type Side = FactsMessage["side"];

/** A whole answer of the engine, by kind of message. */
export interface Answer {
	facts: Array<FactsMessage>;
	coverage: Array<CoverageMessage>;
	diagnostics: Array<DiagnosticMessage>;
	/** The engine first, then each adapter it ran with. */
	analyzers: [engine: Producer, ...adapters: Array<Producer>];
}

/**
 * Reads the engine's messages to their end.
 *
 * @throws SnapshotError `failed` when the engine says so, and `incomplete` when the last message
 * isn't a `complete` that names the engine.
 */
export async function readAnswer(
	messages: Iterable<AnalyzerMessage> | AsyncIterable<AnalyzerMessage>,
): Promise<Answer> {
	const facts: Array<FactsMessage> = [];
	const coverage: Array<CoverageMessage> = [];
	const diagnostics: Array<DiagnosticMessage> = [];
	let last: AnalyzerMessage | undefined;
	for await (const message of messages) {
		last = message;
		if (message.type === "failed") {
			throw new SnapshotError("failed", `The engine failed: ${message.message}`);
		} else if (message.type === "facts") {
			facts.push(message);
		} else if (message.type === "coverage") {
			coverage.push(message);
		} else if (message.type === "diagnostic") {
			diagnostics.push(message);
		}
	}
	const [engine, ...adapters] = last?.type === "complete" ? last.analyzers : [];
	if (engine === undefined) {
		throw new SnapshotError(
			"incomplete",
			"The engine's messages end before its `complete`, so its answer can't be trusted.",
		);
	}
	return { facts, coverage, diagnostics, analyzers: [engine, ...adapters] };
}
