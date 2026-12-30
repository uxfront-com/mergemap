// An engine for the tests, in one process of plain Node: `fake-engine.mjs <behavior> <folder>`.
// It writes its process ID to `pid` in the folder, and `read` there once it has a whole request.
import { createHash } from "node:crypto";
import { writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

const [behavior, folder] = process.argv.slice(2);
writeFileSync(join(folder, "pid"), String(process.pid));

const STDOUT = 1;
const print = (text) => {
	// Whole, also when the pipe is full, so what follows can end the process at once.
	const bytes = Buffer.from(text);
	for (let at = 0; at < bytes.length;) {
		try {
			at += writeSync(STDOUT, bytes, at);
		} catch (error) {
			if (error.code !== "EAGAIN") {
				throw error;
			}
		}
	}
};
const send = (message) => print(`${JSON.stringify(message)}\n`);

/** Reads the request, and gives its ID, its files and a digest of each one's text. */
async function readRequest(input = process.stdin) {
	let requestId;
	const files = [];
	const digests = new Map();
	for await (const line of createInterface({ input })) {
		const message = JSON.parse(line);
		requestId = message.requestId;
		if (message.type === "file") {
			files.push(message);
		} else if (message.type === "source") {
			const { fileId, data } = message;
			digests.set(fileId, (digests.get(fileId) ?? createHash("sha256")).update(data));
		}
	}
	writeFileSync(join(folder, "read"), "");
	return { requestId, files, digests };
}

const none = { status: "unavailable", reason: "A fake engine reads nothing." };
const capabilities = {
	repository: none,
	syntax: none,
	semantics: none,
	framework: none,
	verification: none,
};
const coverage = (requestId, side, scope) => ({
	type: "coverage",
	requestId,
	side,
	coverage: { scope, capabilities },
});
const complete = (requestId) => ({
	type: "complete",
	requestId,
	analyzers: [{ id: "fake-engine", version: "1" }],
});
const note = (requestId, message) => ({
	type: "diagnostic",
	requestId,
	severity: "info",
	message,
});
const cover = ({ requestId, files }) => {
	for (const { side, fileId } of files) {
		send(coverage(requestId, side, { kind: "file", fileId }));
	}
};
const answer = (request) => {
	cover(request);
	send(complete(request.requestId));
};

/** Stays until it's killed, whatever else it's told. */
const stay = () => {
	for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
		process.on(signal, () => {});
	}
	setInterval(() => {}, 60_000);
};

/** What it prints that no error message may repeat. */
const MARKER = "const secretSource";

/** Answers with one line in the place of a message, then goes on to a whole answer. */
const withLine = (lineOf) => async () => {
	const request = await readRequest();
	print(`${lineOf(request)}\n`);
	answer(request);
};

const behaviors = {
	answer: async () => answer(await readRequest()),
	async digests() {
		const request = await readRequest();
		for (const [fileId, digest] of request.digests) {
			send(note(request.requestId, `${fileId} ${digest.digest("hex")}`));
		}
		answer(request);
	},
	async failed() {
		const { requestId } = await readRequest();
		send({ type: "failed", requestId, message: "The request is odd." });
		process.exit(1);
	},
	async "complete with exit code 3"() {
		answer(await readRequest());
		process.exit(3);
	},
	"no complete": async () => cover(await readRequest()),
	async killed() {
		answer(await readRequest());
		process.kill(process.pid, "SIGKILL");
	},
	async "cut line"() {
		const request = await readRequest();
		cover(request);
		print(JSON.stringify(complete(request.requestId)).slice(0, -5));
	},
	"not JSON": withLine(() => MARKER),
	"not UTF-8": async () => {
		const { requestId } = await readRequest();
		const [before, after] = JSON.stringify(note(requestId, "?")).split("?");
		writeSync(STDOUT, Buffer.concat([Buffer.from(before), Buffer.of(0xff), Buffer.from(after)]));
		print("\n");
	},
	"invalid message": withLine(({ requestId }) =>
		JSON.stringify({ type: "facts", requestId, text: MARKER }),
	),
	"another request": withLine(() => JSON.stringify(note("req_other", MARKER))),
	"caller's message": withLine(({ requestId }) =>
		JSON.stringify({ type: "end", requestId, files: 1 }),
	),
	async "long line"() {
		await readRequest();
		// No line end ever comes, so it has to be stopped before one does.
		print("x".repeat(1024 * 1024 + 1));
		stay();
	},
	async "message after complete"() {
		const request = await readRequest();
		answer(request);
		send(note(request.requestId, MARKER));
	},
	async "missing coverage"() {
		const request = await readRequest();
		answer({ ...request, files: request.files.slice(0, -1) });
	},
	async "unsent coverage"() {
		const request = await readRequest();
		answer({ ...request, files: [...request.files, { side: "new", fileId: "file_unsent" }] });
	},
	async "second coverage"() {
		const request = await readRequest();
		answer({ ...request, files: [...request.files, request.files[0]] });
	},
	async "root coverage"() {
		const request = await readRequest();
		send(coverage(request.requestId, "new", { kind: "root", path: "packages/app" }));
		answer(request);
	},
	async "answer in small pieces"() {
		const { requestId, files } = await readRequest();
		const [{ side, fileId }] = files;
		const lines = [
			note(requestId, "é😀"),
			coverage(requestId, side, { kind: "file", fileId }),
			complete(requestId),
		];
		for (const byte of Buffer.from(lines.map((line) => `${JSON.stringify(line)}\n`).join(""))) {
			writeSync(STDOUT, Buffer.of(byte));
			await sleep(0);
		}
	},
	/** Answers, and never exits. */
	async "answer, then stay"() {
		stay();
		answer(await readRequest());
	},
	async environment() {
		process.stderr.write(JSON.stringify(Object.keys(process.env)));
		answer(await readRequest());
	},
	/** Reads nothing at all. */
	deaf: stay,
	async hang() {
		stay();
		await readRequest();
	},
	/** Closes its input at once, and ends later with a code of its own. */
	async "closed input"() {
		process.stdin.destroy();
		await sleep(200);
		process.exit(9);
	},
	/** Reads at most 100 MiB in a second, and says how many bytes came. */
	async slow() {
		let bytes = 0;
		const slowly = async function* () {
			let paused = 0;
			for await (const chunk of process.stdin) {
				bytes += chunk.length;
				if (bytes - paused > 1024 * 1024) {
					paused = bytes;
					await sleep(10);
				}
				yield chunk;
			}
		};
		const request = await readRequest(Readable.from(slowly()));
		send(note(request.requestId, String(bytes)));
		answer(request);
	},
	async noisy() {
		const request = await readRequest();
		await new Promise((resolve) => {
			process.stderr.write(`${"n".repeat(10 * 1024 * 1024)}${MARKER}`, resolve);
		});
		answer(request);
	},
	async "noisy, then not JSON"() {
		await readRequest();
		await new Promise((resolve) => {
			process.stderr.write(MARKER, resolve);
		});
		print(`${MARKER}\n`);
		stay();
	},
};

await behaviors[behavior]();
