import { describe, expect, test } from "vitest";

import { limits, planRequest } from "./request";
import type { AnalysisFile, AnalysisRequest, FileContent } from "./request";
import { fileAt, requestOf } from "./test-support";

const MIB = 1024 * 1024;

/** The files from one index up to another. */
const filesOf = (from: number, to: number): Array<AnalysisFile> =>
	Array.from({ length: to - from }, (_, index) => fileAt(from + index));

/** Every message a request sends, without the text's chunks unless a test needs them. */
async function messagesOf(request: AnalysisRequest, withSource = true) {
	const messages = [];
	let bytes = 0;
	for await (const line of planRequest("req_1", request).lines()) {
		bytes += Buffer.byteLength(line);
		if (withSource || !line.startsWith('{"type":"source"')) {
			messages.push(JSON.parse(line));
		}
	}
	return { messages, bytes };
}

const errorCode = (code: string, message: RegExp) =>
	expect.objectContaining({ code, message: expect.stringMatching(message) });

/** Plans a request with this many changed files and one unchanged one. */
const planChanged = (count: number) =>
	planRequest("req_1", {
		...requestOf(0),
		changed: filesOf(0, count),
		unchanged: [fileAt(-1)],
	});

describe("the file limit", () => {
	test("puts changed files first, in the order given, then unchanged ones", async () => {
		const both = [fileAt(5), { ...fileAt(5), side: "old" as const }, fileAt(1)];
		const { messages } = await messagesOf({
			...requestOf(0),
			changed: both,
			unchanged: [fileAt(0), fileAt(9)],
			read: async () => ({ content: "binary" }),
		});
		expect(messages.map(({ type, fileId, side }) => [type, fileId, side])).toEqual([
			["analyze", undefined, undefined],
			["file", "file_5", "new"],
			["file", "file_5", "old"],
			["file", "file_1", "new"],
			["file", "file_0", "new"],
			["file", "file_9", "new"],
			["end", undefined, undefined],
		]);
		expect(messages.at(-1)).toEqual({ type: "end", requestId: "req_1", files: 5 });
	});

	test("leaves out unchanged files past it, from the end, and counts them", () => {
		const plan = planRequest("req_1", {
			...requestOf(0),
			changed: filesOf(0, limits.files - 2),
			unchanged: filesOf(limits.files, limits.files + 5),
		});
		expect(plan.files).toHaveLength(limits.files);
		expect(plan.files.at(-1)).toEqual(fileAt(limits.files + 1));
		expect(plan.leftOut).toBe(3);
	});

	test("refuses changed files past it, and takes as many as it allows", () => {
		expect(planChanged(limits.files)).toMatchObject({ leftOut: 1 });
		expect(() => planChanged(limits.files + 1)).toThrow(errorCode("too-large", /200001.*200000/));
	});
});

/** A file whose line takes about 6 MiB. */
const longPath = (index: number): AnalysisFile => ({
	...fileAt(index),
	path: `${index}${"p".repeat(6 * MIB)}`,
});

/** Files whose lines take 510 MiB, and one more whose path is this long. */
const fill = (extra: number): AnalysisRequest => ({
	...requestOf(0),
	changed: Array.from({ length: 85 }, (_, index) => longPath(index)).concat({
		...fileAt(85),
		path: "p".repeat(extra),
	}),
	read: async () => ({ content: "inaccessible" }),
});

describe("the bytes of a request", () => {
	test("refuse changed files whose lines alone don't fit", () => {
		const changed = Array.from({ length: 90 }, (_, index) => longPath(index));
		expect(() => planRequest("req_1", { ...requestOf(0), changed })).toThrow(
			errorCode("too-large", /536870912/),
		);
	});

	test("stay under the limit when the lines of the files fill it", async () => {
		const room = limits.request - (await messagesOf(fill(1))).bytes;
		// The `end` line's place is for a longer count of files, so a few bytes stay free.
		const { bytes } = await messagesOf(fill(room - 10));
		expect(bytes).toBeLessThanOrEqual(limits.request);
		expect(bytes).toBeGreaterThan(limits.request - 20);
		expect(() => planRequest("req_1", fill(room + 2))).toThrow(errorCode("too-large", /536870912/));
	});

	test("leave out unchanged files whose lines don't fit", () => {
		const unchanged = Array.from({ length: 90 }, (_, index) => longPath(index));
		const { files, leftOut } = planRequest("req_1", { ...requestOf(1), unchanged });
		expect(files).toHaveLength(86);
		expect(leftOut).toBe(5);
	});

	test("send every file as truncated from the first that doesn't fit, and read no more", async () => {
		const read: Array<string> = [];
		// Each NUL takes six bytes in JSON, so a file of 9 MiB takes 54.
		const text = "\0".repeat(9 * MIB);
		const { messages, bytes } = await messagesOf(
			{
				...requestOf(0),
				// Their own lines take 72 MiB of the request.
				changed: Array.from({ length: 12 }, (_, index) => longPath(index)),
				read: async ({ fileId }): Promise<FileContent> => {
					read.push(fileId);
					return { content: "text", text };
				},
			},
			false,
		);
		const contents = messages.filter(({ type }) => type === "file").map(({ content }) => content);
		expect(contents).toEqual([...Array(8).fill("text"), ...Array(4).fill("truncated")]);
		expect(read).toHaveLength(9);
		expect(bytes).toBeLessThanOrEqual(limits.request);
	});
});

/** What one file with this content sends: its `content`, then each chunk. */
const contentOf = async (content: FileContent) => {
	const { messages } = await messagesOf({ ...requestOf(1), read: async () => content });
	return messages.slice(1, -1).map(({ content: sent, data, last }) => sent ?? [data, last]);
};

describe("a file's content", () => {
	test("of 10 MiB goes as text, and one byte more as truncated", async () => {
		const text = "é".repeat(5 * MIB);
		expect((await contentOf({ content: "text", text }))[0]).toBe("text");
		expect(await contentOf({ content: "text", text: `${text}a` })).toEqual(["truncated"]);
	});

	test("goes with one empty chunk when it's empty, and none when it isn't text", async () => {
		expect(await contentOf({ content: "text", text: "" })).toEqual(["text", ["", true]]);
		expect(await contentOf({ content: "inaccessible" })).toEqual(["inaccessible"]);
	});
});

describe("a chunk", () => {
	/** One more than the most units a chunk takes, so the limit falls inside or before `character`. */
	const UNITS = Math.floor(limits.chunk / 3);

	test.each([
		["an emoji", "😀"],
		["a two-byte character", "é"],
		["a three-byte character", "中"],
	])("never splits %s, and never passes its limit", async (_name, character) => {
		for (const before of [UNITS - 2, UNITS - 1, UNITS]) {
			const text = `${"中".repeat(before)}${character}${character.repeat(UNITS)}`;
			const { messages } = await messagesOf({
				...requestOf(1),
				read: async () => ({ content: "text", text }),
			});
			const chunks = messages.filter(({ type }) => type === "source");
			expect(chunks.map(({ data }) => data).join("") === text).toBe(true);
			expect(chunks.length).toBeGreaterThan(1);
			expect(chunks.map(({ index }) => index)).toEqual([...chunks.keys()]);
			expect(chunks.map(({ last }) => last).indexOf(true)).toBe(chunks.length - 1);
			for (const { data } of chunks) {
				expect(Buffer.byteLength(data)).toBeLessThanOrEqual(limits.chunk);
				expect(data.isWellFormed()).toBe(true);
			}
		}
	});
});

describe("the indexes", () => {
	const commit = "c".repeat(40);
	/** What is sent of these indexes: each one's line as it is, and the bytes of its chunks. */
	async function sentOf(indexes: AnalysisRequest["indexes"]) {
		const { messages } = await messagesOf({ ...requestOf(1), indexes });
		const types = messages.map(({ type }) => type);
		const sent = messages.slice(1, types.indexOf("file"));
		const lasts: Array<boolean> = [];
		const found = sent.reduce<Array<{ content: string; name: string; chunks: Array<Buffer> }>>(
			(found, message) => {
				if (message.type === "index") {
					return [...found, { ...message, chunks: [] }];
				}
				const chunks = found.at(-1)?.chunks ?? [];
				expect(message).toMatchObject({ type: "chunk", index: chunks.length });
				chunks.push(Buffer.from(message.data, "base64"));
				lasts.push(message.last);
				return found;
			},
			[],
		);
		// Each index says which chunk is its last one.
		expect(lasts).toEqual(
			found.flatMap(({ chunks }) => chunks.map((_, at) => at === chunks.length - 1)),
		);
		return found;
	}

	test("go before the files, in chunks that each fit", async () => {
		const bytes = Buffer.from(Array.from({ length: limits.chunk * 2 + 1 }, (_, at) => at % 251));
		const [first, empty, exact] = await sentOf([
			// A view into a larger buffer sends only its own bytes.
			{ name: "index.scip", commit, content: bytes.subarray(1) },
			{ name: "empty.scip", commit: null, content: new Uint8Array() },
			{ name: "exact.scip", commit, content: bytes.subarray(0, limits.chunk) },
		]);
		expect(first).toMatchObject({ name: "index.scip", commit, content: "data" });
		expect(first?.chunks.map(({ length }) => length)).toEqual([limits.chunk, limits.chunk]);
		expect(Buffer.concat(first?.chunks ?? []).equals(bytes.subarray(1))).toBe(true);
		expect(empty).toMatchObject({ commit: null, content: "data" });
		expect(empty?.chunks.map(({ length }) => length)).toEqual([0]);
		expect(exact?.chunks.map(({ length }) => length)).toEqual([limits.chunk]);
	});

	test("are truncated past their limit together, and one left out takes no room", async () => {
		const half = new Uint8Array(limits.indexes / 2);
		const sent = await sentOf([
			{ name: "1", commit, content: half },
			{ name: "2", commit, content: "truncated" },
			{ name: "3", commit, content: new Uint8Array(half.length + 1) },
			{ name: "4", commit, content: half },
			{ name: "5", commit, content: new Uint8Array(1) },
		]);
		expect(sent.map(({ name, content, chunks }) => [name, content, chunks.length > 0])).toEqual([
			["1", "data", true],
			["2", "truncated", false],
			["3", "truncated", false],
			["4", "data", true],
			["5", "truncated", false],
		]);
	});

	test("leave no file out", () => {
		const unchanged = [fileAt(1)];
		const content = new Uint8Array(limits.indexes);
		const indexes = Array.from({ length: 9 }, () => ({ name: "i", commit, content }));
		expect(planRequest("req_1", { ...requestOf(1), unchanged, indexes }).leftOut).toBe(0);
	});
});
