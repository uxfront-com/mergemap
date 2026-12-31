import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

import { writeProgram } from "@mergemap/git/made-repository";

// The part of the test support that needs no Vitest, so Playwright's tests can use it too.

/** One call of a keychain tool. */
interface ToolCall {
	program: string;
	args: Array<string>;
	input: string;
	at: number;
}

/** What both made-up tools run: `node tool.mjs <folder> <program> <arguments>`. */
const toolSource = `
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [folder, program, ...args] = process.argv.slice(2);
const isSaving = args[0] === "-i" || args[0] === "store";
const input = isSaving ? readFileSync(0, "utf8") : "";
appendFileSync(join(folder, "calls"), JSON.stringify({ program, args, input, at: Date.now() }) + "\\n");
const modes = existsSync(join(folder, "mode")) ? readFileSync(join(folder, "mode"), "utf8").split(" ") : [];
if (modes.includes("hang")) {
	setTimeout(() => {}, 60_000);
} else if (modes.includes("fail") || (modes.includes("fail-remove") && /^(delete|clear)/.test(args[0])) || (modes.includes("fail-read") && /^(find|lookup)/.test(args[0]))) {
	// The real tools can repeat what they were given.
	console.error("It failed on " + input);
	console.log(input);
	process.exitCode = args[0] === "-i" ? 0 : 1;
} else {
	const itemAt = (...name) => join(folder, "items", encodeURIComponent(name.join(" ")));
	const secretTool = () => itemAt(args.at(-3), args.at(-1));
	const security = (given) => itemAt(given[given.indexOf("-s") + 1], given[given.indexOf("-a") + 1]);
	const read = (path, absent) => {
		if (existsSync(path)) {
			console.log(readFileSync(path, "utf8"));
		} else {
			process.exitCode = absent;
		}
	};
	const remove = (path, absent) => {
		if (existsSync(path)) {
			rmSync(path);
		} else {
			process.exitCode = absent;
		}
	};
	const actions = {
		"-i": () => {
			for (const line of input.split("\\n").filter(Boolean)) {
				const given = [...line.matchAll(/"([^"]*)"|(\\S+)/g)].map(([, quoted, plain]) => quoted ?? plain);
				if (given[0] !== "add-generic-password") {
					throw new Error("An unknown command: " + line);
				}
				writeFileSync(security(given), given[given.indexOf("-w") + 1]);
			}
		},
		"find-generic-password": () => read(security(args), 44),
		"delete-generic-password": () => remove(security(args), 44),
		store: () => writeFileSync(secretTool(), input),
		lookup: () => read(secretTool(), 1),
		clear: () => remove(secretTool(), 1),
	};
	actions[args[0]]();
}
`;

const programs = ["security", "secret-tool"];

/** A keychain in an empty folder, behind stand-ins for both platforms' tools. */
export function makeKeychainIn(folder: string) {
	const bin = join(folder, "bin");
	const items = join(folder, "items");
	mkdirSync(items);
	writeFileSync(join(folder, "tool.mjs"), toolSource);
	for (const program of programs) {
		writeProgram(
			bin,
			program,
			`exec "${process.execPath}" "${join(folder, "tool.mjs")}" "${folder}" ${program} "$@"`,
		);
	}
	const calls = (): Array<ToolCall> => {
		const path = join(folder, "calls");
		return existsSync(path)
			? readFileSync(path, "utf8")
					.split("\n")
					.filter(Boolean)
					.map((line) => JSON.parse(line))
			: [];
	};
	return {
		/** The folder to put first on `PATH`. */
		bin,
		calls,
		/** The secrets it holds. */
		secrets: () => readdirSync(items).map((name) => readFileSync(join(items, name), "utf8")),
		/** Removes every item, as a person can by hand. */
		empty: () => {
			for (const name of readdirSync(items)) {
				rmSync(join(items, name));
			}
		},
		/** Makes the tools fail, fail only to remove or to read, or never answer. */
		setMode: (mode: "works" | "fail" | "fail-remove" | "fail-read" | "hang") =>
			writeFileSync(join(folder, "mode"), mode),
	};
}
export type FakeKeychain = ReturnType<typeof makeKeychainIn>;

/**
 * Fails when a command with this `PATH` would find a real keychain tool, so that no test can reach
 * the machine's own keychain.
 */
export function refuseRealKeychain(path: string, { bin }: Pick<FakeKeychain, "bin">): void {
	for (const program of programs) {
		const found = path
			.split(delimiter)
			.find((folder) => !isAbsolute(folder) || existsSync(join(folder, program)));
		if (found !== undefined && found !== bin) {
			throw new Error(`A test would run the real \`${program}\`, in ${found}.`);
		}
	}
}
