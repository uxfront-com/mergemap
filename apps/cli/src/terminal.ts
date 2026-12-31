import { once } from "node:events";
import { createInterface } from "node:readline";
import { inspect } from "node:util";

import { messageOf } from "./error";

/** Every control character but a line end, any of which could make a terminal do something. */
const controls = /(?!\n)\p{Cc}/gu;

/** Text that a repository can have a part in, like a path or a branch, made safe to print. */
export const printable = (text: string): string => text.replaceAll(controls, "�");

export function say(text: string): void {
	process.stdout.write(`${printable(text)}\n`);
}

/** Says what went wrong, with the stack only when it's asked for. */
export function complain(error: unknown): void {
	process.stderr.write(`${printable(messageOf(error))}\n`);
	if (process.env.MERGEMAP_DEBUG === "1") {
		process.stderr.write(`${inspect(error)}\n`);
	}
}

/** Ends the command as `SIGTERM` does once nothing reads what it prints, like after `| head`. */
export function endWithReader(): void {
	let isGone = false;
	const end = () => {
		if (!isGone) {
			isGone = true;
			process.kill(process.pid, "SIGTERM");
		}
	};
	process.stdout.on("error", end);
	process.stderr.on("error", end);
}

/** Whether there is a person to ask. */
export const canAsk = (): boolean => process.stdin.isTTY && process.stdout.isTTY;

/** Asks a yes or no question. Anything but a yes is a no. Fails once the signal is aborted. */
export async function askYesNo(question: string, signal: AbortSignal): Promise<boolean> {
	const lines = createInterface({ input: process.stdin, terminal: false });
	process.stdout.write(`${printable(question)} [y/N] `);
	try {
		// The input can end without a line, like after Ctrl+D.
		const line = await Promise.race([
			once(lines, "line", { signal }).then(([text]) => String(text)),
			once(lines, "close", { signal }).then(() => ""),
		]);
		return /^\s*y(es)?\s*$/i.test(line);
	} finally {
		lines.close();
	}
}

/** Asks for a number from 1 to `last`, again until it gets one. Nothing once the input ends. */
export async function askNumber(question: string, last: number): Promise<number | undefined> {
	// Without `terminal`, Ctrl+C stays the signal it is, which ends the command.
	const lines = createInterface({ input: process.stdin, terminal: false });
	process.stdout.write(question);
	try {
		for await (const line of lines) {
			const number = /^\d+$/.test(line.trim()) ? Number(line) : 0;
			if (number >= 1 && number <= last) {
				return number;
			}
			process.stdout.write(`Type a number from 1 to ${last}: `);
		}
		return undefined;
	} finally {
		lines.close();
	}
}
