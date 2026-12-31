import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

import { findProgram } from "@mergemap/git";

import { CommandError } from "./error";

/** How long the tool may take before the wait needs a reason, like a dialog that asks to unlock. */
const QUIET_WAIT_MS = 1000;

/** Which credential an item holds. Neither part has a character that a tool would read as more. */
export interface ItemName {
	/** The service's origin. */
	service: string;
	credentialId: string;
}

/** The system's own store for secrets. Each call throws a `CommandError` when the tool fails. */
export interface Keychain {
	/** Saves, reads and removes a value of its own, to learn whether the keychain can be used. */
	check(service: string, signal: AbortSignal): Promise<void>;
	/** @param secret Letters, digits and `-._~+/=` only, up to 1,024 of them. */
	save(name: ItemName, secret: string, signal: AbortSignal): Promise<void>;
	/** The secret, or nothing when there is no such item. */
	read(name: ItemName, signal?: AbortSignal): Promise<string | undefined>;
	/** Removes an item. One that isn't there is no error. */
	remove(name: ItemName, signal?: AbortSignal): Promise<void>;
}

/** How a tool ended, and what it printed. */
interface Ending {
	code: number | null;
	output: string;
	errors: string;
}

/** One platform's tool, by what it's called with. No secret is ever among the arguments. */
interface Tool {
	program: string;
	keychain: string;
	/** What to do when there's no such program. */
	missing: string;
	save(name: ItemName, secret: string): { args: Array<string>; input: string };
	read(name: ItemName): Array<string>;
	remove(name: ItemName): Array<string>;
	/** Whether a failure only says that there's no such item. */
	isAbsent(ending: Ending): boolean;
}

const MACOS_NOT_FOUND = 44;

const macos: Tool = {
	program: "security",
	keychain: "the macOS Keychain",
	missing: "It comes with macOS, in /usr/bin, so check your PATH.",
	save: ({ service, credentialId }, secret) => ({
		// Given as an argument, the secret would show in the list of processes.
		args: ["-i"],
		input: `add-generic-password -U -s "Mergemap ${service}" -a "${credentialId}" -w "${secret}"\n`,
	}),
	read: ({ service, credentialId }) => [
		"find-generic-password",
		"-s",
		`Mergemap ${service}`,
		"-a",
		credentialId,
		"-w",
	],
	remove: ({ service, credentialId }) => [
		"delete-generic-password",
		"-s",
		`Mergemap ${service}`,
		"-a",
		credentialId,
	],
	isAbsent: ({ code }) => code === MACOS_NOT_FOUND,
};

const attributes = ({ service, credentialId }: ItemName): Array<string> => [
	"application",
	"mergemap",
	"service",
	service,
	"credential",
	credentialId,
];

const linux: Tool = {
	program: "secret-tool",
	keychain: "the Secret Service",
	missing: "Install it, often in the package libsecret-tools or libsecret.",
	save: (name, secret) => ({
		args: ["store", `--label=Mergemap ${name.service}`, ...attributes(name)],
		input: secret,
	}),
	read: (name) => ["lookup", ...attributes(name)],
	remove: (name) => ["clear", ...attributes(name)],
	isAbsent: ({ code, errors }) => code === 1 && errors.trim() === "",
};

function run(
	program: string,
	args: Array<string>,
	input: string,
	signal?: AbortSignal,
): Promise<Ending> {
	return new Promise((resolve, reject) => {
		const child = spawn(program, args, { signal });
		const ending: Ending = { code: null, output: "", errors: "" };
		child.stdout.on("data", (chunk: Buffer) => (ending.output += chunk.toString()));
		child.stderr.on("data", (chunk: Buffer) => (ending.errors += chunk.toString()));
		child.on("error", reject);
		child.on("close", (code) => resolve({ ...ending, code }));
		// A tool that ends before it reads says why by its exit code.
		child.stdin.on("error", () => {});
		child.stdin.end(input);
	});
}

/**
 * The keychain of this machine.
 *
 * @param say Tells the person why the command waits.
 * @throws CommandError when the platform has none, or its tool isn't installed.
 */
export async function findKeychain(
	say: (line: string) => void,
	platform: NodeJS.Platform = process.platform,
): Promise<Keychain> {
	const tool = { darwin: macos, linux }[platform as string];
	if (tool === undefined) {
		throw new CommandError("Mergemap can sign in on macOS and Linux only, for now.");
	}
	const program = await findProgram(tool.program);
	if (program === undefined) {
		throw new CommandError(
			`Mergemap keeps your sign-in in ${tool.keychain}, and can't find its program \`${tool.program}\`. ${tool.missing}`,
		);
	}

	// What the tool printed can hold the secret, so no error repeats it, and none has it as a cause.
	const failure = (doing: string, code: number | null) =>
		new CommandError(
			`Mergemap couldn't ${doing} ${tool.keychain}: \`${tool.program}\` failed${code === null ? "" : ` with exit code ${code}`}. Check that the keychain is there and unlocked, then try again.`,
		);

	async function call(doing: string, args: Array<string>, signal?: AbortSignal, input = "") {
		const timer = setTimeout(
			() => say(`Waiting for ${tool?.keychain}. It may be asking you to unlock it.`),
			QUIET_WAIT_MS,
		);
		try {
			return await run(program as string, args, input, signal);
		} catch {
			throw failure(doing, null);
		} finally {
			clearTimeout(timer);
		}
	}

	const keychain: Keychain = {
		async check(service, signal) {
			const name = { service, credentialId: randomUUID() };
			try {
				await keychain.save(name, randomUUID(), signal);
			} catch (error) {
				// The first failure says more than a second one would.
				await keychain.remove(name).catch(() => {});
				throw error;
			}
			await keychain.remove(name);
		},
		async save(name, secret, signal) {
			const doing = "save to";
			const { args, input } = tool.save(name, secret);
			const { code } = await call(doing, args, signal, input);
			// `security -i` ends with 0 also when the command it read has failed.
			if (code !== 0 || (await keychain.read(name, signal)) !== secret) {
				throw failure(doing, code === 0 ? null : code);
			}
		},
		async read(name, signal) {
			const doing = "read from";
			const ending = await call(doing, tool.read(name), signal);
			if (ending.code === 0) {
				return ending.output.replace(/\n$/, "");
			}
			if (tool.isAbsent(ending)) {
				return undefined;
			}
			throw failure(doing, ending.code);
		},
		async remove(name, signal) {
			const doing = "remove your sign-in from";
			const ending = await call(doing, tool.remove(name), signal);
			if (ending.code !== 0 && !tool.isAbsent(ending)) {
				throw failure(doing, ending.code);
			}
		},
	};
	return keychain;
}
