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

const usage =
	"Usage: mergemap [--target <ref>] [--head <ref>] [--base <commit>] [--no-open] [--clear-cache]";

/** @throws CommandError for an argument the command doesn't take. */
export function readOptions(args: Array<string>): Options {
	try {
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
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		throw new CommandError(`${reason}\n${usage}`, { cause: error });
	}
}
