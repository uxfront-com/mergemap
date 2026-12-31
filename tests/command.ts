import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { request as send } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Runs the built `mergemap` command, for its tests in Vitest and in Playwright.

/** The folder the build puts the whole command in. */
export const commandFolder = join(import.meta.dirname, "../apps/cli/dist");

const POLL_MS = 20;
/** Longer than the command waits for a store that is in use. */
const PATIENCE_MS = 25_000;

export interface CommandOptions {
	/** The checkout to run it in. */
	cwd: string;
	args?: Array<string>;
	env: NodeJS.ProcessEnv;
	/** Another copy of `commandFolder`. */
	folder?: string;
}

/** A command that was started. */
export interface RunningCommand {
	child: ChildProcess;
	/** Everything it has printed, in the order it came. */
	output(): string;
	/** Waits until its output has a match, and gives it. It fails once the command has ended. */
	printed(pattern: RegExp, patience?: number): Promise<RegExpExecArray>;
	/** Waits for the link that opens the review. */
	link(patience?: number): Promise<string>;
	/** Sends a signal, if one is given, and waits for the end. */
	ended(signal?: NodeJS.Signals): Promise<{ code: number | null; output: string }>;
}

/** Follows what a process prints. */
export function follow(child: ChildProcess): RunningCommand {
	let output = "";
	for (const stream of [child.stdout, child.stderr]) {
		stream?.on("data", (chunk: Buffer) => (output += chunk.toString()));
	}
	const closed = once(child, "close");
	let isOver = false;
	void closed.then(() => (isOver = true));
	const printed = async (pattern: RegExp, patience = PATIENCE_MS): Promise<RegExpExecArray> => {
		const deadline = performance.now() + patience;
		for (;;) {
			// Read first, so what came just before the end still counts.
			const wasOver = isOver;
			const match = pattern.exec(output);
			if (match !== null) {
				return match;
			}
			if (wasOver || performance.now() > deadline) {
				throw new Error(`The command never printed ${pattern}. It printed:\n${output}`);
			}
			await sleep(POLL_MS);
		}
	};
	return {
		child,
		output: () => output,
		printed,
		link: async (patience) => (await printed(/http:\/\/\S+\/launch\/\S+(?=\r?\n)/, patience))[0],
		async ended(signal) {
			if (signal !== undefined) {
				child.kill(signal);
			}
			await closed;
			return { code: child.exitCode, output };
		},
	};
}

/** Starts the command. */
export const startCommand = ({ cwd, args = [], env, folder = commandFolder }: CommandOptions) =>
	follow(
		spawn(process.execPath, [join(folder, "main.mjs"), ...args], {
			cwd,
			env,
			stdio: ["ignore", "pipe", "pipe"],
		}),
	);

/**
 * Starts the command in a terminal of its own, so a test can type into it.
 *
 * @param nodeOptions What Node gets before the program, like a module to load first.
 */
export function startInTerminal({
	cwd,
	args = [],
	env,
	folder = commandFolder,
	nodeOptions = [],
}: CommandOptions & { nodeOptions?: Array<string> }) {
	const line = [process.execPath, ...nodeOptions, join(folder, "main.mjs"), ...args];
	// `script` makes the terminal, and takes what is typed from a pipe.
	const script =
		process.platform === "linux"
			? ["-qec", line.map((part) => `'${part}'`).join(" "), "/dev/null"]
			: ["-q", "/dev/null", ...line];
	const child = spawn("/bin/sh", ["-c", `/bin/cat | exec script "$@"`, "sh", ...script], {
		cwd,
		env,
		stdio: "pipe",
		// A group of its own, so a Ctrl+C meant for the test leaves what carries the typing alive.
		detached: true,
	});
	const command = follow(child);
	return {
		...command,
		/** Answers a question once it's there. */
		async answer(question: RegExp, typed: string) {
			await command.printed(question);
			child.stdin.write(`${typed}\n`);
		},
		/** Types Ctrl+C, and waits for the end. */
		async stop() {
			child.stdin.write("\u0003");
			child.stdin.end();
			await command.ended();
		},
		/** Ends the terminal at once, and with it the command. It does nothing once both have ended. */
		kill() {
			if (child.pid === undefined) {
				return;
			}
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch (error) {
				const isGone = error instanceof Error && "code" in error && error.code === "ESRCH";
				if (!isGone) {
					throw error;
				}
			}
		},
	};
}

/** An answer, as it came over the wire. */
export interface Answer {
	status: number;
	headers: IncomingHttpHeaders;
	text: string;
}

/** Sends one request with its path as it's written, which `fetch` would tidy up first. */
export function ask(
	origin: string,
	path: string,
	{
		method = "GET",
		headers = {},
		body,
	}: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> {
	const { hostname, port } = new URL(origin);
	return new Promise((resolve, reject) => {
		const request = send({ hostname, port, path, method, headers }, (response) => {
			const chunks: Array<Buffer> = [];
			response.on("data", (chunk: Buffer) => chunks.push(chunk));
			response.on("end", () =>
				resolve({
					status: response.statusCode ?? 0,
					headers: response.headers,
					text: Buffer.concat(chunks).toString(),
				}),
			);
			response.on("error", reject);
		});
		request.on("error", reject);
		request.end(body);
	});
}

/** Uses a link, and gives the page it leads to and a way to call the server with its session. */
export async function enter(link: string) {
	const { origin, pathname } = new URL(link);
	const { status, headers } = await ask(origin, pathname);
	const [cookie = ""] = (headers["set-cookie"]?.[0] ?? "").split(";");
	const page = headers.location ?? "";
	const reviewId = /^\/reviews\/([^/]+)/.exec(page)?.[1] ?? "";
	return {
		status,
		origin,
		cookie,
		page,
		reviewId,
		/** A request of the page's own. */
		call: (path: string, method = "GET", body?: unknown) =>
			ask(origin, path, {
				method,
				headers:
					method === "GET" ? { cookie } : { cookie, origin, "content-type": "application/json" },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
	};
}
