import { parseArgs } from "node:util";

import { CommandError } from "./error";

/** What a run was asked for. Each revision is as it was typed. */
export interface Options {
	target?: string;
	head: string;
	base?: string;
	/** Whether to open the browser. */
	open: boolean;
	clearCache: boolean;
}

/** What the command was asked to do. */
export type Command =
	| { name: "review"; options: Options }
	| { name: "sign-in"; open: boolean }
	| { name: "sign-out"; discardUnsent: boolean };

const usage = `Usage: mergemap [--target <ref>] [--head <ref>] [--base <commit>] [--no-open] [--clear-cache]
       mergemap sign-in [--no-open]
       mergemap sign-out [--discard-unsent]`;

/** Runs a reader of arguments, and adds how to use the command to what it refuses. */
function orUsage<T>(read: () => T): T {
	try {
		return read();
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new CommandError(`${reason}\n${usage}`, { cause: error });
	}
}

/** @throws CommandError for an argument the command doesn't take. */
export function readOptions(args: Array<string>): Options {
	return orUsage(() => {
		const { values } = parseArgs({
			args,
			options: {
				target: { type: "string" },
				head: { type: "string", default: "HEAD" },
				base: { type: "string" },
				"no-open": { type: "boolean", default: false },
				"clear-cache": { type: "boolean", default: false },
			},
		});
		const { target, head, base } = values;
		return { target, head, base, open: !values["no-open"], clearCache: values["clear-cache"] };
	});
}

/** @throws CommandError for an argument that the command, or the one it names, doesn't take. */
export function readCommand(args: Array<string>): Command {
	const [name, ...rest] = args;
	if (name === "sign-in") {
		const options = { "no-open": { type: "boolean", default: false } } as const;
		const { values } = orUsage(() => parseArgs({ args: rest, options }));
		return { name, open: !values["no-open"] };
	}
	if (name === "sign-out") {
		const options = { "discard-unsent": { type: "boolean", default: false } } as const;
		const { values } = orUsage(() => parseArgs({ args: rest, options }));
		return { name, discardUnsent: values["discard-unsent"] };
	}
	return { name: "review", options: readOptions(args) };
}
