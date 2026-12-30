import { isUtf8 } from "node:buffer";

import { GitError } from "./error";
import type { Git } from "./process";

/** The largest blob whose content is read: 100 MiB, GitHub's own limit for a file. */
export const BLOB_SIZE_LIMIT = 100 * 1024 * 1024;

const NEWLINE = 0x0a;

const asInput = (ids: Array<string>): string => ids.map((id) => `${id}\n`).join("");

/**
 * The size of each blob, with no content read. An ID that isn't a blob in the local repository
 * is left out.
 */
export async function blobSizes(git: Git, ids: Array<string>): Promise<Map<string, number>> {
	const sizes = new Map<string, number>();
	if (ids.length === 0) {
		return sizes;
	}
	const output = await git.read(["cat-file", "--batch-check"], asInput(ids));
	for (const line of output.toString().split("\n")) {
		const [id = "", type, size] = line.split(" ");
		if (type === "blob") {
			sizes.set(id, Number(size));
		}
	}
	return sizes;
}

/** Reads the content of blobs that are all there, and hands each one over as it arrives. */
export async function readBlobs(
	git: Git,
	ids: Array<string>,
	receive: (id: string, content: Buffer) => void,
): Promise<void> {
	if (ids.length === 0) {
		return;
	}
	let chunks: Array<Buffer> = [];
	let length = 0;
	let needed = 1;
	await git.stream(["cat-file", "--batch"], asInput(ids), (chunk) => {
		chunks.push(chunk);
		length += chunk.length;
		if (length < needed) {
			return;
		}
		// Each blob is a header line, `<id> blob <size>`, then its content and a newline.
		let data = Buffer.concat(chunks);
		for (;;) {
			const headerEnd = data.indexOf(NEWLINE);
			if (headerEnd === -1) {
				needed = data.length + 1;
				break;
			}
			const header = data.toString("utf8", 0, headerEnd);
			const [id = "", type, size] = header.split(" ");
			if (type !== "blob") {
				throw new GitError("failed", `git cat-file gave no blob: ${header}`);
			}
			const contentEnd = headerEnd + 1 + Number(size);
			if (data.length <= contentEnd) {
				needed = contentEnd + 1;
				break;
			}
			receive(id, data.subarray(headerEnd + 1, contentEnd));
			data = data.subarray(contentEnd + 1);
		}
		chunks = [data];
		length = data.length;
	});
}

/** Bytes as a string that holds them exactly, or nothing when they aren't valid UTF-8. */
export function decodeUtf8(bytes: Buffer): string | undefined {
	return isUtf8(bytes) ? bytes.toString("utf8") : undefined;
}

/** A blob's content as text, or nothing when it's binary: it has a NUL byte or isn't UTF-8. */
export function decodeText(content: Buffer): string | undefined {
	return content.includes(0) ? undefined : decodeUtf8(content);
}

/**
 * Hands over the text of each blob, once for each ID, as it arrives. It is nothing when the blob
 * is binary, missing, too large or not a blob.
 */
export async function readTexts(
	git: Git,
	ids: Array<string>,
	receive: (id: string, text: string | undefined) => void,
): Promise<void> {
	const wanted = [...new Set(ids)];
	const sizes = await blobSizes(git, wanted);
	const isReadable = (id: string): boolean => (sizes.get(id) ?? Infinity) <= BLOB_SIZE_LIMIT;
	await readBlobs(git, wanted.filter(isReadable), (id, content) =>
		receive(id, decodeText(content)),
	);
	for (const id of wanted.filter((it) => !isReadable(it))) {
		receive(id, undefined);
	}
}
