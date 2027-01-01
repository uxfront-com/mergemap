import { parseArgs } from "node:util";

import { isDataPolicy, policies } from "@mergemap/sync";
import type { DataPolicy } from "@mergemap/sync";

import { CommandError } from "./error";

/** What a run was asked for. Each revision is as it was typed. */
export interface Options {
	target?: string;
	head: string;
	base?: string;
	/** Whether to open the browser. */
	open: boolean;
	clearCache: boolean;
	/** The paths of the SCIP indexes to link calls with. */
	indexes: Array<string>;
	/** The number of the pull request to share the review on. */
	pull?: number;
	/** The widest policy to share under. */
	policy?: DataPolicy;
}

/** What the command was asked to do. */
export type Command =
	| { name: "review"; options: Options }
	| { name: "sign-in"; open: boolean }
	| { name: "sign-out"; discardUnsent: boolean };

const usage = `Usage: mergemap [--target <ref>] [--head <ref>] [--base <commit>] [--no-open] [--clear-cache]
                [--index <file>]... [--pull <number>] [--policy <name>]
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

const pullNumber = /^#?([1-9]\d{0,8})$/;

/** The number of a pull request as a person types it, like `12` or `#12`. */
export function readPull(given: string): number | undefined {
	const [, digits] = pullNumber.exec(given.trim()) ?? [];
	return digits === undefined ? undefined : Number(digits);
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
				index: { type: "string", multiple: true, default: [] },
				pull: { type: "string" },
				policy: { type: "string" },
			},
		});
		const { target, head, base, policy, index: indexes } = values;
		const pull = values.pull === undefined ? undefined : readPull(values.pull);
		if (values.pull !== undefined && pull === undefined) {
			throw new Error("--pull takes the number of a pull request, like --pull 12.");
		}
		if (policy !== undefined && !isDataPolicy(policy)) {
			throw new Error(`--policy takes one of ${policies.join(", ")}.`);
		}
		const [open, clearCache] = [!values["no-open"], values["clear-cache"]];
		return { target, head, base, open, clearCache, indexes, pull, policy };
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
