import { validate } from "@mergemap/contracts";
import type {
	CompleteMessage,
	CoverageMessage,
	DiagnosticMessage,
	FactsMessage,
} from "@mergemap/contracts";

import { AnalyzerError } from "./error";
import type { AnalysisFile } from "./request";

/** The most bytes in one line, without its line end, as the contract has it. */
export const LINE_LIMIT = 1024 * 1024;
const NEWLINE = 0x0a;

/** A message that is part of a result. */
export type AnswerMessage = FactsMessage | DiagnosticMessage | CoverageMessage | CompleteMessage;

/** Collects what the engine answers to one request. */
export interface AnswerReader {
	/**
	 * Takes the next bytes of the engine's output.
	 *
	 * @throws AnalyzerError `failed` or `invalid-answer`.
	 */
	receive(chunk: Buffer): void;
	/**
	 * The whole answer, once the output has ended.
	 *
	 * @throws AnalyzerError `crashed` or `invalid-answer` when it isn't whole.
	 */
	finish(): Array<AnswerMessage>;
}

/** No message here quotes a line or a parser's own error, since each can hold source. */
const invalid = (message: string): AnalyzerError => new AnalyzerError("invalid-answer", message);

const keyOf = (side: string, fileId: string): string => `${side}:${fileId}`;

/** Reads the answer to a request that sent these files. */
export function readAnswer(requestId: string, files: Array<AnalysisFile>): AnswerReader {
	const sent = new Set(files.map(({ side, fileId }) => keyOf(side, fileId)));
	const covered = new Set<string>();
	const messages: Array<AnswerMessage> = [];
	const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
	/** The line that has no end yet, in the pieces it came in. */
	let pieces: Array<Buffer> = [];
	let length = 0;
	let number = 1;

	const cover = ({ side, coverage: { scope } }: CoverageMessage) => {
		// Coverage of a project root is about no single file.
		if (scope.kind !== "file") {
			return;
		}
		const key = keyOf(side, scope.fileId);
		if (!sent.has(key)) {
			throw invalid(
				`The engine covered the ${side} side of ${scope.fileId}, which it wasn't sent.`,
			);
		}
		if (covered.has(key)) {
			throw invalid(`The engine covered the ${side} side of ${scope.fileId} twice.`);
		}
		covered.add(key);
	};

	const readLine = (line: Buffer) => {
		let document: unknown;
		try {
			document = JSON.parse(decoder.decode(line));
		} catch {
			throw invalid(`Line ${number} of the engine's answer isn't JSON.`);
		}
		const result = validate("analyzer-message", document);
		if (!result.ok) {
			throw invalid(`Line ${number} of the engine's answer isn't a message of the contract.`);
		}
		const message = result.value;
		if (message.requestId !== requestId) {
			throw invalid(`Line ${number} of the engine's answer is for another request.`);
		}
		if (messages.at(-1)?.type === "complete") {
			throw invalid(`Line ${number} of the engine's answer follows its \`complete\` message.`);
		}
		switch (message.type) {
			case "failed":
				// The engine puts no source in this message.
				throw new AnalyzerError("failed", `The engine refused the analysis: ${message.message}`);
			case "coverage":
				cover(message);
				break;
			case "facts":
			case "diagnostic":
			case "complete":
				break;
			default:
				throw invalid(
					`Line ${number} of the engine's answer is a \`${message.type}\` message, which only a caller sends.`,
				);
		}
		messages.push(message);
	};

	const add = (piece: Buffer) => {
		pieces.push(piece);
		length += piece.length;
		if (length > LINE_LIMIT) {
			throw invalid(`Line ${number} of the engine's answer is over ${LINE_LIMIT} bytes.`);
		}
	};

	return {
		receive(chunk) {
			let start = 0;
			let end = chunk.indexOf(NEWLINE);
			while (end !== -1) {
				add(chunk.subarray(start, end));
				readLine(Buffer.concat(pieces));
				pieces = [];
				length = 0;
				number++;
				start = end + 1;
				end = chunk.indexOf(NEWLINE, start);
			}
			add(chunk.subarray(start));
		},
		finish() {
			if (length > 0) {
				throw new AnalyzerError("crashed", `The engine ended in the middle of line ${number}.`);
			}
			if (messages.at(-1)?.type !== "complete") {
				throw new AnalyzerError("crashed", "The engine ended before its answer was complete.");
			}
			const missing = files.filter(({ side, fileId }) => !covered.has(keyOf(side, fileId)));
			const [first] = missing;
			if (first !== undefined) {
				throw invalid(
					`The engine gave no coverage for ${missing.length} of ${files.length} files. The first is the ${first.side} side of ${first.fileId}.`,
				);
			}
			return messages;
		},
	};
}
