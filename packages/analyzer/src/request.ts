import { PROTOCOL_VERSION } from "@mergemap/contracts";
import type {
	AnalyzeMessage,
	ChunkMessage,
	EndMessage,
	FileMessage,
	IndexMessage,
	SourceMessage,
} from "@mergemap/contracts";

import { AnalyzerError } from "./error";

const KIB = 1024;
const MIB = 1024 * KIB;

/** The most a request can hold: the engine's own `Limits`, in `crates/engine/src/request.rs`. */
export const limits = {
	/** The bytes in one chunk of a file, as UTF-8, or of an index. */
	chunk: 128 * KIB,
	/** The bytes of UTF-8 in one file. */
	file: 10 * MIB,
	/** The bytes of all the lines but those of the indexes, with their line ends. */
	request: 512 * MIB,
	/** The `file` messages, both sides together. */
	files: 200_000,
	/** The bytes of all the indexes together. */
	indexes: 128 * MIB,
} as const;

/** The most bytes of UTF-8 that one UTF-16 unit can take. */
const BYTES_PER_UNIT = 3;
const CHUNK_UNITS = Math.floor(limits.chunk / BYTES_PER_UNIT);

/** A file on one side of the comparison. A modified or renamed file is two, `old` and `new`. */
export interface AnalysisFile {
	fileId: string;
	side: "old" | "new";
	path: string;
	blob: string;
}

/** A file's text, or why it has none. */
export type FileContent =
	| { content: "text"; text: string }
	| { content: "binary" | "truncated" | "inaccessible" };

/** A SCIP index of one side's code. The engine uses it only when it's shown to match that side. */
export interface SemanticIndex {
	/** The name of its file, for the messages about it. */
	name: string;
	/** The ID of the commit it was made from, or `null` when nothing says so. */
	commit: string | null;
	/** Its bytes, or `truncated` when it's known to be over 128 MiB. */
	content: Uint8Array | "truncated";
}

export interface AnalysisRequest {
	/** The commit ID of the base. */
	base: string;
	/** The commit ID of the head. */
	head: string;
	/** Always sent, first and in this order. */
	changed: Array<AnalysisFile>;
	/** Files a resolver needs. Those past a limit are left out, from the end. */
	unchanged?: Array<AnalysisFile>;
	/** They leave no file out. One that takes them over 128 MiB together is sent as truncated. */
	indexes?: Array<SemanticIndex>;
	/**
	 * Gives a file's content. It's called for one file at a time, in the order sent, and not at all
	 * once the request is full. Answer `truncated` for a file known to be over 10 MiB, since its
	 * text would be in memory for nothing.
	 */
	read(file: AnalysisFile): Promise<FileContent>;
	/** Cancels the analysis. */
	signal?: AbortSignal;
}

/** A request that fits the limits, with room set aside for each of its files. */
export interface PlannedRequest {
	/** The files that go to the engine, in order. */
	files: Array<AnalysisFile>;
	/** How many unchanged files don't. */
	leftOut: number;
	/** The request's lines, each read from its file when it's asked for. */
	lines(): AsyncGenerator<string, void, undefined>;
}

type SentMessage =
	| AnalyzeMessage
	| IndexMessage
	| ChunkMessage
	| FileMessage
	| SourceMessage
	| EndMessage;

const lineOf = (message: SentMessage): string => `${JSON.stringify(message)}\n`;

function fileLine(
	requestId: string,
	{ fileId, side, path, blob }: AnalysisFile,
	content: FileMessage["content"],
): string {
	return lineOf({ type: "file", requestId, fileId, side, path, blob, content });
}

/** Splits a text into chunks that each fit the limit, never inside a surrogate pair. */
export function chunksOf(text: string): Array<string> {
	const chunks: Array<string> = [];
	let start = 0;
	do {
		let end = Math.min(start + CHUNK_UNITS, text.length);
		// A code point over 0xFFFF starts at the last unit, so its second half is past the end.
		if (end < text.length && (text.codePointAt(end - 1) ?? 0) > 0xff_ff) {
			end--;
		}
		chunks.push(text.slice(start, end));
		start = end;
	} while (start < text.length);
	return chunks;
}

/** What a file sends: its `file` line's content, and the lines of its text. */
interface Body {
	content: FileMessage["content"];
	source: Array<string>;
}

async function bodyOf(
	requestId: string,
	file: AnalysisFile,
	request: AnalysisRequest,
): Promise<Body> {
	const { fileId, side } = file;
	try {
		const answer = await request.read(file);
		if (answer.content !== "text") {
			return { content: answer.content, source: [] };
		}
		if (Buffer.byteLength(answer.text) > limits.file) {
			return { content: "truncated", source: [] };
		}
		const chunks = chunksOf(answer.text);
		const source = chunks.map((data, index) =>
			lineOf({
				type: "source",
				requestId,
				fileId,
				side,
				index,
				last: index === chunks.length - 1,
				data,
			}),
		);
		return { content: "text", source };
	} catch (error) {
		throw new AnalyzerError("read-failed", `The ${side} side of ${fileId} couldn't be read.`, {
			cause: error,
		});
	}
}

/** The lines of every index, each read from its bytes when it's asked for. */
function* indexLines(
	requestId: string,
	indexes: Array<SemanticIndex>,
): Generator<string, void, undefined> {
	let spare: number = limits.indexes;
	for (const { name, commit, content } of indexes) {
		const announced = { type: "index", requestId, name, commit } as const;
		if (content === "truncated" || content.length > spare) {
			yield lineOf({ ...announced, content: "truncated" });
			continue;
		}
		spare -= content.length;
		yield lineOf({ ...announced, content: "data" });
		const bytes = Buffer.from(content.buffer, content.byteOffset, content.length);
		let index = 0;
		let end = 0;
		do {
			const start = end;
			end = Math.min(start + limits.chunk, bytes.length);
			const data = bytes.toString("base64", start, end);
			yield lineOf({ type: "chunk", requestId, index, last: end === bytes.length, data });
			index += 1;
		} while (end < bytes.length);
	}
}

const bytesOf = (lines: Array<string>): number =>
	lines.reduce((bytes, line) => bytes + Buffer.byteLength(line), 0);

/**
 * Chooses what a request sends. Every changed file has its place before any unchanged one does.
 *
 * @throws AnalyzerError `too-large` when the changed files alone are over a limit.
 */
export function planRequest(requestId: string, request: AnalysisRequest): PlannedRequest {
	const { base, head, changed, unchanged = [], indexes = [] } = request;
	const opening = lineOf({
		type: "analyze",
		requestId,
		protocolVersion: PROTOCOL_VERSION,
		base,
		head,
	});
	const ending = (files: number) => lineOf({ type: "end", requestId, files });
	// The longest `content` there is, so a file's line never takes more than its place.
	const placeOf = (file: AnalysisFile) =>
		Buffer.byteLength(fileLine(requestId, file, "inaccessible"));

	if (changed.length > limits.files) {
		throw new AnalyzerError(
			"too-large",
			`The comparison has ${changed.length} changed files, counting both sides, and an analysis takes at most ${limits.files}.`,
		);
	}
	let reserved = bytesOf([opening, ending(limits.files)]);
	for (const file of changed) {
		reserved += placeOf(file);
	}
	if (reserved > limits.request) {
		throw new AnalyzerError(
			"too-large",
			`The list of changed files takes ${reserved} bytes, and an analysis takes at most ${limits.request}.`,
		);
	}
	const files = [...changed];
	for (const file of unchanged) {
		const place = placeOf(file);
		if (files.length === limits.files || reserved + place > limits.request) {
			break;
		}
		files.push(file);
		reserved += place;
	}

	return {
		files,
		leftOut: changed.length + unchanged.length - files.length,
		async *lines() {
			yield opening;
			yield* indexLines(requestId, indexes);
			/** The bytes left for text, or nothing once a file's text didn't fit. */
			let spare: number | undefined = limits.request - reserved;
			for (const file of files) {
				let body: Body = { content: "truncated", source: [] };
				if (spare !== undefined) {
					const found = await bodyOf(requestId, file, request);
					const bytes = bytesOf(found.source);
					if (bytes <= spare) {
						body = found;
						spare -= bytes;
					} else {
						spare = undefined;
					}
				}
				yield fileLine(requestId, file, body.content);
				yield* body.source;
			}
			yield ending(files.length);
		},
	};
}
