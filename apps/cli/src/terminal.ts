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

/**
 * The next line a person types, or nothing once the input has ended, like after Ctrl+D. Fails once
 * the signal is aborted.
 */
async function nextLine(signal: AbortSignal): Promise<string | undefined> {
	signal.throwIfAborted();
	if (process.stdin.readableEnded) {
		// It says so once, to the question before this one.
		return undefined;
	}
	// Without `terminal`, Ctrl+C stays the signal it is.
	const lines = createInterface({ input: process.stdin, terminal: false });
	try {
		return await Promise.race([
			once(lines, "line").then(([text]) => String(text)),
			once(lines, "close", { signal }).then(() => undefined),
		]);
	} finally {
		lines.close();
	}
}

/** Asks a yes or no question. Anything but a yes is a no. Fails once the signal is aborted. */
export async function askYesNo(question: string, signal: AbortSignal): Promise<boolean> {
	process.stdout.write(`${printable(question)} [y/N] `);
	return /^\s*y(es)?\s*$/i.test((await nextLine(signal)) ?? "");
}

/** Asks for one line of text. Nothing once the input ends. Fails once the signal is aborted. */
export async function askText(question: string, signal: AbortSignal): Promise<string | undefined> {
	process.stdout.write(printable(question));
	return (await nextLine(signal))?.trim();
}

/**
 * Asks for a number from 1 to `last`, again until it gets one. Nothing once the input ends. Fails
 * once the signal is aborted.
 */
export async function askNumber(
	question: string,
	last: number,
	signal: AbortSignal,
): Promise<number | undefined> {
	let line = await askText(question, signal);
	while (line !== undefined) {
		const number = /^\d+$/.test(line) ? Number(line) : 0;
		if (number >= 1 && number <= last) {
			return number;
		}
		line = await askText(`Type a number from 1 to ${last}: `, signal);
	}
	return undefined;
}
